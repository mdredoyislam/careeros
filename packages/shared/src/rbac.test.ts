import { test } from 'node:test';
import assert from 'node:assert/strict';
import { can, canManageRole, isRole, ROLES, PERMISSIONS, ROLE_PERMISSIONS } from './rbac';

test('roles are strictly nested: each role has every permission of the role below', () => {
  for (let i = 1; i < ROLES.length; i++) {
    const higher = ROLE_PERMISSIONS[ROLES[i - 1]];
    for (const p of ROLE_PERMISSIONS[ROLES[i]]) assert.ok(higher.has(p), `${ROLES[i - 1]} lacks ${p}`);
  }
});

test('only OWNER can delete a workspace', () => {
  assert.deepEqual(ROLES.filter((r) => can(r, 'workspace.delete')), ['OWNER']);
});

test('VIEWER is read-only and cannot see the audit log', () => {
  for (const p of PERMISSIONS) if (!p.endsWith('.read')) assert.equal(can('VIEWER', p), false, p);
  assert.equal(can('VIEWER', 'audit.read'), false);
  assert.equal(can('VIEWER', 'workspace.read'), true);
});

test('missing role grants nothing', () => {
  assert.equal(can(null, 'workspace.read'), false);
  assert.equal(can(undefined, 'workspace.read'), false);
});

test('canManageRole prevents escalation', () => {
  assert.equal(canManageRole('ADMIN', 'MEMBER', 'ADMIN'), true);
  assert.equal(canManageRole('ADMIN', 'MEMBER', 'OWNER'), false);
  assert.equal(canManageRole('ADMIN', 'OWNER', 'MEMBER'), false);
  assert.equal(canManageRole('OWNER', 'OWNER', 'ADMIN'), true);
  assert.equal(canManageRole('MEMBER', 'VIEWER', 'MEMBER'), false);
  assert.equal(canManageRole('ADMIN', 'ADMIN'), true);
});

test('isRole', () => {
  assert.equal(isRole('ADMIN'), true);
  assert.equal(isRole('GOD'), false);
  assert.equal(isRole(1), false);
});

test('connections are admin+, billing is owner-only', () => {
  assert.deepEqual(ROLES.filter((r) => can(r, 'connections.manage')), ['OWNER', 'ADMIN']);
  assert.deepEqual(ROLES.filter((r) => can(r, 'billing.manage')), ['OWNER']);
});

test('only owners and admins approve marketplace tasks', () => {
  assert.deepEqual(ROLES.filter((r) => can(r, 'marketplace.approve')), ['OWNER', 'ADMIN']);
});

test('plan limits', async () => {
  const { withinLimit, PLAN_LIMITS } = await import('./plans');
  assert.equal(withinLimit('FREE', 'cvs', 1), true);
  assert.equal(withinLimit('FREE', 'cvs', 2), false);
  assert.equal(withinLimit('PRO', 'cvs', 10_000), true);
  assert.equal(PLAN_LIMITS.FREE.aiTailoring, false);
  assert.equal(withinLimit('FREE', 'agentRunsPerMonth', 4), false);
  assert.notEqual(PLAN_LIMITS.PRO.agentRunsPerMonth, null); // runs spend AI tokens, so Pro is capped too
});

test('auto-apply is paced on every plan and Free is lower', async () => {
  const { withinLimit, PLAN_LIMITS } = await import('./plans');
  assert.equal(PLAN_LIMITS.FREE.autoSubmitsPerDay, 5);
  assert.equal(PLAN_LIMITS.PRO.autoSubmitsPerDay, 25);
  assert.equal(withinLimit('FREE', 'autoSubmitsPerDay', 4), true);
  assert.equal(withinLimit('FREE', 'autoSubmitsPerDay', 5), false);
});

test('marketplace pacing is conservative and Free is lower', async () => {
  const { MARKET_LIMITS } = await import('./plans');
  assert.ok(MARKET_LIMITS.PRO.proposalsPerDay <= 10);
  assert.ok(MARKET_LIMITS.PRO.gigUpdatesPerDay <= 3);
  for (const k of ['proposalsPerDay', 'gigUpdatesPerDay', 'searchesPerDay'] as const) {
    assert.ok(MARKET_LIMITS.FREE[k] < MARKET_LIMITS.PRO[k], k);
    assert.ok(MARKET_LIMITS.FREE[k] > 0, k);
  }
  assert.equal(MARKET_LIMITS.FREE.profileUpdatesPerDay, 1); // a profile changes at most once a day, on every plan
  assert.equal(MARKET_LIMITS.PRO.profileUpdatesPerDay, 1);
});
