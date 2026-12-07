import { randomBytes } from 'node:crypto';
import { checkFormat, maskUsername, openSecret, sealSecret, statusFor, toPublic } from './platforms';

const key = randomBytes(32).toString('hex');

describe('connection helpers', () => {
  it('masks usernames without leaking the middle', () => {
    expect(maskUsername('rina.das@gmail.com')).toBe('r***@gmail.com');
    expect(maskUsername('rinadas')).toBe('ri***s');
    expect(maskUsername('ab')).toBe('a***');
    expect(maskUsername(null)).toBeNull();
  });

  it('checks format only', () => {
    expect(checkFormat('LINKEDIN', 'rina-das', true)).toEqual([]);
    expect(checkFormat('LINKEDIN', 'rina@x.org', false)).toEqual(['No password saved']);
    expect(checkFormat('X', 'not a handle!', true)).toEqual(['Username has an unexpected format']);
    expect(checkFormat('GMAIL', 'nope', false)).toEqual(['Not a valid email address']);
    expect(checkFormat('GMAIL', 'a@gmail.com', false)).toEqual([]);
  });

  it('derives status; Gmail stays NOT_CONNECTED until OAuth', () => {
    expect(statusFor('UPWORK', [], true)).toBe('CONNECTED');
    expect(statusFor('UPWORK', ['x'], true)).toBe('NEEDS_ATTENTION');
    expect(statusFor('UPWORK', ['x'], false)).toBe('NOT_CONNECTED');
    expect(statusFor('GMAIL', [], false)).toBe('NOT_CONNECTED');
  });

  it('binds the ciphertext to its row', () => {
    const blob = sealSecret('conn_1', 'hunter2', key);
    expect(blob).toMatch(/^v1\./);
    expect(blob).not.toContain('hunter2');
    expect(openSecret('conn_1', blob, key)).toBe('hunter2');
    expect(() => openSecret('conn_2', blob, key)).toThrow(/does not belong/);
  });

  it('never exposes the secret or ciphertext', () => {
    const now = new Date();
    const out = toPublic({ id: 'c', platform: 'FIVERR', label: 'Gigs', username: 'rinadas', secretEnc: 'v1.a.b.c', status: 'CONNECTED', lastCheckedAt: null, createdAt: now, updatedAt: now });
    expect(out).toMatchObject({ hasSecret: true, username: 'ri***s' });
    expect(JSON.stringify(out)).not.toContain('v1.a.b.c');
    expect(out).not.toHaveProperty('secretEnc');
  });

  it('never exposes OAuth tokens or the provider account id', () => {
    const now = new Date();
    const out = toPublic({ id: 'c', platform: 'GMAIL', label: 'Gmail', username: 'r@gmail.com', secretEnc: null, status: 'CONNECTED', lastCheckedAt: null, createdAt: now, updatedAt: now, authType: 'OAUTH', oauthEnc: 'v1.x.y.z', externalId: 'sub-123', scopes: ['openid'], tokenExpiresAt: now }, true);
    expect(out).toMatchObject({ authType: 'OAUTH', scopes: ['openid'], tokenExpiresAt: now, oauthConfigured: true });
    expect(out).not.toHaveProperty('oauthEnc');
    expect(out).not.toHaveProperty('externalId');
    expect(JSON.stringify(out)).not.toMatch(/v1\.x|sub-123/);
  });
});
