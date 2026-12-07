import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { openSecret } from '../src/connections/platforms';
import type { PrismaService } from '../src/prisma/prisma.service';
import { addMember, bootApp, H, PW, setPlan, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let owner: Awaited<ReturnType<typeof signup>>;
let admin: Awaited<ReturnType<typeof signup>>;
let member: Awaited<ReturnType<typeof signup>>;
let outsider: Awaited<ReturnType<typeof signup>>;
const SECRET = 'Pl@intext-Secret-9137';

beforeAll(async () => {
  ({ app, prisma } = await bootApp());
  owner = await signup(app, 'Conn Owner', 'conn-owner@conn.test');
  admin = await signup(app, 'Conn Admin', 'conn-admin@conn.test');
  member = await signup(app, 'Conn Member', 'conn-member@conn.test');
  outsider = await signup(app, 'Conn Outsider', 'conn-outsider@conn.test');
  await addMember(prisma, owner.ws, 'conn-admin@conn.test', 'ADMIN');
  await addMember(prisma, owner.ws, 'conn-member@conn.test', 'MEMBER');
});

afterAll(async () => {
  await app?.close();
});

const base = () => `/api/workspaces/${owner.ws}/connections`;

describe('connections', () => {
  let id: string;

  it('creates a connection whose response never carries the secret', async () => {
    const res = await admin.a.post(base()).set(H).send({ platform: 'LINKEDIN', label: 'Main LinkedIn', username: 'rina-das', secret: SECRET }).expect(201);
    id = res.body.id;
    expect(res.body).toMatchObject({ platform: 'LINKEDIN', hasSecret: true, status: 'CONNECTED', username: 'ri***s' });
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(JSON.stringify(res.body)).not.toMatch(/v1\./);
    const list = await member.a.get(base()).expect(200);
    expect(list.body).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(SECRET);
    expect(list.body[0]).not.toHaveProperty('secretEnc');
  });

  it('stores ciphertext bound to the row, which decrypts', async () => {
    const row = await prisma.connection.findUniqueOrThrow({ where: { id } });
    expect(row.secretEnc).toMatch(/^v1\./);
    expect(row.secretEnc).not.toContain(SECRET);
    const key = app.get(ConfigService).get<string>('ENCRYPTION_KEY')!;
    expect(openSecret(id, row.secretEnc!, key)).toBe(SECRET);
    expect(() => openSecret('someone-else', row.secretEnc!, key)).toThrow();
  });

  it('keeps the secret out of the audit trail', async () => {
    const logs = await prisma.auditLog.findMany({ where: { workspaceId: owner.ws, action: { startsWith: 'connection.' } } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });

  it('rotates the secret and checks format without leaking either', async () => {
    const res = await admin.a.post(`${base()}/${id}/secret`).set(H).send({ secret: 'N3w-secret-value' }).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('N3w-secret-value');
    const row = await prisma.connection.findUniqueOrThrow({ where: { id } });
    expect(openSecret(id, row.secretEnc!, app.get(ConfigService).get<string>('ENCRYPTION_KEY')!)).toBe('N3w-secret-value');
    const check = await owner.a.post(`${base()}/${id}/check`).set(H).expect(200);
    expect(check.body.lastCheckedAt).toBeTruthy();
    expect(check.body.issues).toEqual([]);
  });

  it('MEMBER can read but not manage', async () => {
    await member.a.get(base()).expect(200);
    await member.a.post(base()).set(H).send({ platform: 'UPWORK', label: 'x', username: 'abc', secret: 'x' }).expect(403);
    await member.a.patch(`${base()}/${id}`).set(H).send({ label: 'pwned' }).expect(403);
    await member.a.post(`${base()}/${id}/secret`).set(H).send({ secret: 'x' }).expect(403);
    await member.a.delete(`${base()}/${id}`).set(H).expect(403);
  });

  it('isolates tenants', async () => {
    await outsider.a.get(base()).expect(404);
    await outsider.a.delete(`${base()}/${id}`).set(H).expect(404);
    // A connection id from another workspace is invisible through the outsider's own workspace.
    await outsider.a.patch(`/api/workspaces/${outsider.ws}/connections/${id}`).set(H).send({ label: 'pwned' }).expect(404);
    await outsider.a.post(`/api/workspaces/${outsider.ws}/connections/${id}/secret`).set(H).send({ secret: 'x' }).expect(404);
    expect((await outsider.a.get(`/api/workspaces/${outsider.ws}/connections`).expect(200)).body).toEqual([]);
  });

  it('rejects a Gmail password with a 400 that explains OAuth', async () => {
    const res = await owner.a.post(base()).set(H).send({ platform: 'GMAIL', label: 'Inbox', username: 'rina@gmail.com', secret: 'x' }).expect(400);
    expect(res.body.message).toMatch(/OAuth/);
    const ok = await owner.a.post(base()).set(H).send({ platform: 'GMAIL', label: 'Inbox', username: 'rina@gmail.com' }).expect(201);
    expect(ok.body).toMatchObject({ status: 'NOT_CONNECTED', hasSecret: false });
  });

  it('rejects unknown fields and platforms', async () => {
    await owner.a.post(base()).set(H).send({ platform: 'MYSPACE', label: 'x' }).expect(400);
    await owner.a.post(base()).set(H).send({ platform: 'X', label: 'x', secretEnc: 'v1.a.b.c' }).expect(400);
  });

  it('enforces the FREE connections limit with 402', async () => {
    await owner.a.post(base()).set(H).send({ platform: 'FIVERR', label: 'Gigs', username: 'rinadas' }).expect(402);
    await setPlan(prisma, owner.ws, 'PRO');
    await owner.a.post(base()).set(H).send({ platform: 'FIVERR', label: 'Gigs', username: 'rinadas' }).expect(201);
    await setPlan(prisma, owner.ws, 'FREE');
  });

  it('delete wipes the row and its secret', async () => {
    await admin.a.delete(`${base()}/${id}`).set(H).expect(204);
    expect(await prisma.connection.findUnique({ where: { id } })).toBeNull();
  });
});

describe('billing', () => {
  let root: ReturnType<typeof request.agent>;
  let reqId: string;
  const billing = () => `/api/workspaces/${owner.ws}/billing`;

  beforeAll(async () => {
    await signup(app, 'Conn Root', 'conn-root@conn.test');
    await prisma.user.update({ where: { email: 'conn-root@conn.test' }, data: { isSuperAdmin: true } });
    root = request.agent(app.getHttpServer());
    await root.post('/api/auth/login').set(H).send({ email: 'conn-root@conn.test', password: PW }).expect(200);
  });

  it('reports usage against plan limits', async () => {
    const res = await member.a.get(`${billing()}/usage`).expect(200);
    expect(res.body.plan).toBe('FREE');
    expect(res.body.limits.connections).toBe(2);
    expect(res.body.usage).toMatchObject({ members: 3, connections: 2 });
    expect(res.body.usage).toHaveProperty('cvs');
  });

  it('only the owner can request an upgrade', async () => {
    await admin.a.post(`${billing()}/upgrade-requests`).set(H).send({}).expect(403);
    await member.a.post(`${billing()}/upgrade-requests`).set(H).send({}).expect(403);
    await outsider.a.post(`${billing()}/upgrade-requests`).set(H).send({}).expect(404);
  });

  it('allows one pending request per workspace', async () => {
    const res = await owner.a.post(`${billing()}/upgrade-requests`).set(H).send({ message: 'We need more <b>connections</b>' }).expect(201);
    reqId = res.body.id;
    expect(res.body.status).toBe('PENDING');
    await owner.a.post(`${billing()}/upgrade-requests`).set(H).send({}).expect(409);
    expect((await owner.a.get(billing()).expect(200)).body.pending.id).toBe(reqId);
  });

  it('is forbidden on admin routes for normal users', async () => {
    await owner.a.get('/api/admin/billing/requests').expect(403);
    await owner.a.post(`/api/admin/billing/requests/${reqId}/approve`).set(H).expect(403);
    await owner.a.post(`/api/admin/billing/requests/${reqId}/decline`).set(H).expect(403);
  });

  it('a super admin approves and the plan becomes PRO', async () => {
    const list = await root.get('/api/admin/billing/requests').expect(200);
    expect(list.body.map((r: { id: string }) => r.id)).toContain(reqId);
    const res = await root.post(`/api/admin/billing/requests/${reqId}/approve`).set(H).expect(200);
    expect(res.body.status).toBe('APPROVED');
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: owner.ws } })).plan).toBe('PRO');
    await root.post(`/api/admin/billing/requests/${reqId}/decline`).set(H).expect(409);
  });

  it('the owner can downgrade to FREE; admins cannot', async () => {
    await admin.a.post(`${billing()}/downgrade`).set(H).expect(403);
    const res = await owner.a.post(`${billing()}/downgrade`).set(H).expect(200);
    expect(res.body.plan).toBe('FREE');
  });

  it('a declined request leaves the plan alone', async () => {
    const { body } = await owner.a.post(`${billing()}/upgrade-requests`).set(H).send({}).expect(201);
    await root.post(`/api/admin/billing/requests/${body.id}/decline`).set(H).expect(200);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: owner.ws } })).plan).toBe('FREE');
  });
});
