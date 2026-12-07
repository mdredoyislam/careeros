import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { QueueService } from '../src/queue/queue.module';

// Runs against the careeros_test database (see the test:e2e script) and the real Redis.
const H = { 'X-Requested-With': 'careeros' };
const PW = 'Str0ng-Passw0rd';

let app: INestApplication;
let prisma: PrismaService;
const http = () => request(app.getHttpServer());

/** A cookie-carrying client, like a browser tab. */
function agent() {
  return request.agent(app.getHttpServer());
}

async function signup(name: string, email: string) {
  const a = agent();
  const res = await a.post('/api/auth/register').set(H).send({ name, email, password: PW }).expect(201);
  return { a, me: res.body, ws: res.body.workspaces[0].id as string };
}

// Mailpit (docker compose) catches every outgoing email; tests read the real message back.
const MAILPIT = process.env.MAILPIT_API || 'http://localhost:8025';
interface Mail { ID: string; Subject: string; To: { Address: string }[] }

async function inbox(to: string, subjectMatch: RegExp, timeoutMs = 8000): Promise<{ subject: string; html: string; text: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages } = (await res.json()) as { messages: Mail[] };
    const hit = messages.find((m) => subjectMatch.test(m.Subject));
    if (hit) {
      const full = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as { Subject: string; HTML: string; Text: string };
      return { subject: full.Subject, html: full.HTML, text: full.Text };
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`No email to ${to} matching ${subjectMatch}`);
}

const tokenFrom = (text: string, path: string) => new URL(text.match(new RegExp(`https?://\\S+${path}\\S*`))![0]).searchParams.get('token')!;

const cookie = (res: request.Response, name: string) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${name}=`));

beforeAll(async () => {
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication());
  await app.init();
  prisma = app.get(PrismaService);
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');
});

afterAll(async () => {
  await app?.close();
});

describe('health', () => {
  it('reports db and redis up', async () => {
    const res = await http().get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up', redis: 'up' });
  });
});

describe('auth', () => {
  it('registers, creates an owned workspace and sets httpOnly cookies', async () => {
    const res = await http().post('/api/auth/register').set(H).send({ name: 'Rina Das', email: 'Rina@Example.org ', password: PW }).expect(201);
    expect(res.body.user).toMatchObject({ email: 'rina@example.org', name: 'Rina Das', isSuperAdmin: false });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.workspaces).toHaveLength(1);
    expect(res.body.workspaces[0]).toMatchObject({ role: 'OWNER', plan: 'FREE' });
    expect(cookie(res, 'cos_at')).toMatch(/HttpOnly/i);
    expect(cookie(res, 'cos_rt')).toMatch(/Path=\/api\/auth/);
  });

  it('rejects duplicate email, weak password and unknown fields', async () => {
    await http().post('/api/auth/register').set(H).send({ name: 'Rina', email: 'rina@example.org', password: PW }).expect(409);
    await http().post('/api/auth/register').set(H).send({ name: 'X Y', email: 'weak@example.org', password: 'password' }).expect(400);
    await http().post('/api/auth/register').set(H).send({ name: 'X Y', email: 'x@example.org', password: PW, isSuperAdmin: true }).expect(400);
  });

  it('blocks state-changing requests without the CSRF header', async () => {
    await http().post('/api/auth/login').send({ email: 'rina@example.org', password: PW }).expect(403);
  });

  it('logs in, reads /me, and fails with the same message for wrong password or unknown email', async () => {
    const a = agent();
    await a.post('/api/auth/login').set(H).send({ email: 'rina@example.org', password: PW }).expect(200);
    await a.get('/api/auth/me').expect(200);
    const wrong = await http().post('/api/auth/login').set(H).send({ email: 'rina@example.org', password: 'Wr0ng-password' }).expect(401);
    const unknown = await http().post('/api/auth/login').set(H).send({ email: 'nobody@example.org', password: PW }).expect(401);
    expect(wrong.body.message).toEqual(unknown.body.message);
  });

  it('requires auth for protected routes', async () => {
    await http().get('/api/auth/me').expect(401);
    await http().get('/api/auth/me').set('Cookie', 'cos_at=not-a-jwt').expect(401);
  });

  it('rotates refresh tokens and revokes the family when an old one is replayed', async () => {
    const login = await http().post('/api/auth/login').set(H).send({ email: 'rina@example.org', password: PW }).expect(200);
    const rt1 = cookie(login, 'cos_rt')!.split(';')[0];
    const at1 = cookie(login, 'cos_at')!.split(';')[0];

    const r2 = await http().post('/api/auth/refresh').set(H).set('Cookie', rt1).expect(200);
    const rt2 = cookie(r2, 'cos_rt')!.split(';')[0];
    expect(rt2).not.toEqual(rt1);

    // Replay rt1 after the grace window: theft. Every session in the family dies, including rt2 and at1.
    await prisma.session.updateMany({ where: { replacedBy: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    await http().post('/api/auth/refresh').set(H).set('Cookie', rt1).expect(401);
    await http().post('/api/auth/refresh').set(H).set('Cookie', rt2).expect(401);
    await http().get('/api/auth/me').set('Cookie', at1).expect(401);
  });

  it('logout revokes the session immediately', async () => {
    const a = agent();
    await a.post('/api/auth/login').set(H).send({ email: 'rina@example.org', password: PW }).expect(200);
    await a.get('/api/auth/me').expect(200);
    await a.post('/api/auth/logout').set(H).expect(200);
    await a.get('/api/auth/me').expect(401);
  });
});

describe('email verification and password reset', () => {
  it('emails a verification link on signup that works once', async () => {
    const { a, me } = await signup('Vera Fy', 'vera@mail.test');
    expect(me.user.emailVerified).toBe(false);
    const mail = await inbox('vera@mail.test', /Verify your email/);
    const token = tokenFrom(mail.text, '/verify-email');
    expect(mail.html).toContain('/verify-email?token=');
    await http().post('/api/auth/verify-email').set(H).send({ token }).expect(200);
    expect((await a.get('/api/auth/me').expect(200)).body.user.emailVerified).toBe(true);
    await http().post('/api/auth/verify-email').set(H).send({ token }).expect(400);
    await a.post('/api/auth/verify-email/resend').set(H).expect(400);
  });

  it('only the newest verification link works after a resend', async () => {
    const { a } = await signup('Re Send', 'resend@mail.test');
    const first = tokenFrom((await inbox('resend@mail.test', /Verify/)).text, '/verify-email');
    await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
    await a.post('/api/auth/verify-email/resend').set(H).expect(202);
    const second = tokenFrom((await inbox('resend@mail.test', /Verify/)).text, '/verify-email');
    await http().post('/api/auth/verify-email').set(H).send({ token: first }).expect(400);
    await http().post('/api/auth/verify-email').set(H).send({ token: second }).expect(200);
  });

  it('forgot-password does not reveal whether an account exists', async () => {
    const known = await http().post('/api/auth/forgot-password').set(H).send({ email: 'vera@mail.test' }).expect(202);
    const unknown = await http().post('/api/auth/forgot-password').set(H).send({ email: 'ghost@mail.test' }).expect(202);
    expect(known.body).toEqual(unknown.body);
    await expect(inbox('ghost@mail.test', /Reset/, 1500)).rejects.toThrow();
  });

  it('resets the password with a single-use link and signs out every session', async () => {
    const live = agent();
    await live.post('/api/auth/login').set(H).send({ email: 'vera@mail.test', password: PW }).expect(200);
    await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
    await http().post('/api/auth/forgot-password').set(H).send({ email: 'vera@mail.test' }).expect(202);
    const token = tokenFrom((await inbox('vera@mail.test', /Reset your CareerOS password/)).text, '/reset-password');

    await http().post('/api/auth/reset-password').set(H).send({ token, password: 'weak' }).expect(400);
    await http().post('/api/auth/reset-password').set(H).send({ token, password: 'N3w-Passw0rd!' }).expect(200);
    await http().post('/api/auth/reset-password').set(H).send({ token, password: 'An0ther-Passw0rd' }).expect(400);

    await live.get('/api/auth/me').expect(401);
    await http().post('/api/auth/login').set(H).send({ email: 'vera@mail.test', password: PW }).expect(401);
    await http().post('/api/auth/login').set(H).send({ email: 'vera@mail.test', password: 'N3w-Passw0rd!' }).expect(200);
  });

  it('rejects an expired reset token', async () => {
    await http().post('/api/auth/forgot-password').set(H).send({ email: 'resend@mail.test' }).expect(202);
    const token = tokenFrom((await inbox('resend@mail.test', /Reset/)).text, '/reset-password');
    await prisma.userToken.updateMany({ where: { kind: 'RESET_PASSWORD', usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await http().post('/api/auth/reset-password').set(H).send({ token, password: 'N3w-Passw0rd!' }).expect(400);
  });
});

describe('multi-tenancy and RBAC', () => {
  let owner: Awaited<ReturnType<typeof signup>>;
  let outsider: Awaited<ReturnType<typeof signup>>;
  let viewer: Awaited<ReturnType<typeof signup>>;
  let admin: Awaited<ReturnType<typeof signup>>;

  beforeAll(async () => {
    owner = await signup('Owner One', 'owner@acme.test');
    outsider = await signup('Out Sider', 'outsider@other.test');
    viewer = await signup('Vee Viewer', 'viewer@acme.test');
    admin = await signup('Ad Min', 'admin@acme.test');
  });

  it('hides other tenants\' workspaces behind 404', async () => {
    await outsider.a.get(`/api/workspaces/${owner.ws}`).expect(404);
    await outsider.a.get(`/api/workspaces/${owner.ws}/members`).expect(404);
    await outsider.a.patch(`/api/workspaces/${owner.ws}`).set(H).send({ name: 'pwned' }).expect(404);
  });

  it('invites via a single-use token bound to the invited email', async () => {
    const inv = await owner.a.post(`/api/workspaces/${owner.ws}/invitations`).set(H).send({ email: 'viewer@acme.test', role: 'VIEWER' }).expect(201);
    expect(inv.body.token).toBeDefined();
    const mail = await inbox('viewer@acme.test', /invited you to/);
    expect(mail.text).toContain(`/invite/${inv.body.token}`);
    expect(mail.subject).toContain('Owner One');
    const stored = await prisma.invitation.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect(stored.tokenHash).not.toEqual(inv.body.token);

    await outsider.a.post('/api/workspaces/invitations/accept').set(H).send({ token: inv.body.token }).expect(403);
    await viewer.a.post('/api/workspaces/invitations/accept').set(H).send({ token: inv.body.token }).expect(200);
    await viewer.a.post('/api/workspaces/invitations/accept').set(H).send({ token: inv.body.token }).expect(404);

    const inv2 = await owner.a.post(`/api/workspaces/${owner.ws}/invitations`).set(H).send({ email: 'admin@acme.test', role: 'ADMIN' }).expect(201);
    await admin.a.post('/api/workspaces/invitations/accept').set(H).send({ token: inv2.body.token }).expect(200);
  });

  it('VIEWER can read but not write', async () => {
    await viewer.a.get(`/api/workspaces/${owner.ws}`).expect(200);
    await viewer.a.get(`/api/workspaces/${owner.ws}/members`).expect(200);
    await viewer.a.patch(`/api/workspaces/${owner.ws}`).set(H).send({ name: 'nope' }).expect(403);
    await viewer.a.post(`/api/workspaces/${owner.ws}/invitations`).set(H).send({ email: 'z@acme.test', role: 'VIEWER' }).expect(403);
    await viewer.a.get(`/api/workspaces/${owner.ws}/audit`).expect(403);
  });

  it('ADMIN manages members but cannot escalate to or touch OWNER', async () => {
    const members = (await owner.a.get(`/api/workspaces/${owner.ws}/members`).expect(200)).body as { id: string; role: string; user: { email: string } }[];
    const ownerM = members.find((m) => m.role === 'OWNER')!;
    const viewerM = members.find((m) => m.user.email === 'viewer@acme.test')!;

    await admin.a.patch(`/api/workspaces/${owner.ws}/members/${viewerM.id}`).set(H).send({ role: 'MEMBER' }).expect(200);
    await admin.a.patch(`/api/workspaces/${owner.ws}/members/${viewerM.id}`).set(H).send({ role: 'OWNER' }).expect(403);
    await admin.a.patch(`/api/workspaces/${owner.ws}/members/${ownerM.id}`).set(H).send({ role: 'VIEWER' }).expect(403);
    await admin.a.delete(`/api/workspaces/${owner.ws}/members/${ownerM.id}`).set(H).expect(403);
    await admin.a.post(`/api/workspaces/${owner.ws}/invitations`).set(H).send({ email: 'x@acme.test', role: 'OWNER' }).expect(403);
    await admin.a.delete(`/api/workspaces/${owner.ws}`).set(H).expect(403);
  });

  it('the last owner cannot demote themselves or leave', async () => {
    const members = (await owner.a.get(`/api/workspaces/${owner.ws}/members`)).body as { id: string; role: string }[];
    const ownerM = members.find((m) => m.role === 'OWNER')!;
    await owner.a.patch(`/api/workspaces/${owner.ws}/members/${ownerM.id}`).set(H).send({ role: 'ADMIN' }).expect(400);
    await owner.a.delete(`/api/workspaces/${owner.ws}/members/${ownerM.id}`).set(H).expect(400);
  });

  it('a member can leave, then loses access', async () => {
    const members = (await owner.a.get(`/api/workspaces/${owner.ws}/members`)).body as { id: string; user: { email: string } }[];
    const v = members.find((m) => m.user.email === 'viewer@acme.test')!;
    await viewer.a.delete(`/api/workspaces/${owner.ws}/members/${v.id}`).set(H).expect(204);
    await viewer.a.get(`/api/workspaces/${owner.ws}`).expect(404);
  });

  it('writes an audit trail visible to admins', async () => {
    const res = await admin.a.get(`/api/workspaces/${owner.ws}/audit`).expect(200);
    const actions = res.body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['member.invited', 'member.joined', 'member.role_changed', 'member.left']));
  });

  it('cannot delete your only workspace, can delete an extra one', async () => {
    await owner.a.delete(`/api/workspaces/${owner.ws}`).set(H).expect(400);
    const extra = await owner.a.post('/api/workspaces').set(H).send({ name: 'Side Project' }).expect(201);
    await owner.a.delete(`/api/workspaces/${extra.body.id}`).set(H).expect(204);
  });
});

describe('super admin', () => {
  let root: ReturnType<typeof agent>;
  let user: Awaited<ReturnType<typeof signup>>;

  beforeAll(async () => {
    user = await signup('Plain User', 'plain@users.test');
    await signup('Root Admin', 'root@careeros.test');
    await prisma.user.update({ where: { email: 'root@careeros.test' }, data: { isSuperAdmin: true } });
    root = agent();
    await root.post('/api/auth/login').set(H).send({ email: 'root@careeros.test', password: PW }).expect(200);
  });

  it('is forbidden for normal users', async () => {
    await user.a.get('/api/admin/stats').expect(403);
    await user.a.get('/api/admin/users').expect(403);
  });

  it('shows platform stats and searchable users/workspaces', async () => {
    const stats = (await root.get('/api/admin/stats').expect(200)).body;
    expect(stats.users).toBeGreaterThanOrEqual(6);
    expect(stats.signupsByDay).toHaveLength(14);
    const users = (await root.get('/api/admin/users?q=plain').expect(200)).body;
    expect(users.items.map((u: { email: string }) => u.email)).toEqual(['plain@users.test']);
    const ws = (await root.get('/api/admin/workspaces').expect(200)).body;
    expect(ws.items[0]).toHaveProperty('owner');
  });

  it('suspending a user kills their live session and blocks login', async () => {
    await user.a.get('/api/auth/me').expect(200);
    await root.patch(`/api/admin/users/${user.me.user.id}/status`).set(H).send({ status: 'SUSPENDED' }).expect(200);
    await user.a.get('/api/auth/me').expect(401);
    await http().post('/api/auth/login').set(H).send({ email: 'plain@users.test', password: PW }).expect(403);
    await root.patch(`/api/admin/users/${user.me.user.id}/status`).set(H).send({ status: 'ACTIVE' }).expect(200);
    await http().post('/api/auth/login').set(H).send({ email: 'plain@users.test', password: PW }).expect(200);
  });

  it('changes a workspace plan', async () => {
    const res = await root.patch(`/api/admin/workspaces/${user.ws}/plan`).set(H).send({ plan: 'PRO' }).expect(200);
    expect(res.body.plan).toBe('PRO');
    await root.patch(`/api/admin/workspaces/${user.ws}/plan`).set(H).send({ plan: 'ENTERPRISE' }).expect(400);
  });

  it('enqueues and processes a BullMQ job', async () => {
    const { jobId } = (await root.post('/api/admin/queues/ping').set(H).expect(202)).body;
    expect(jobId).toBeDefined();
    const q = app.get(QueueService);
    for (let i = 0; i < 50; i++) {
      if ((await q.counts()).completed > 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect((await q.counts()).completed).toBeGreaterThan(0);
  });
});
