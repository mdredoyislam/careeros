import { decryptSecret, encryptSecret } from './crypto';

const KEY = 'ab'.repeat(32);

describe('secret encryption', () => {
  it('round-trips and never stores the plaintext', () => {
    const blob = encryptSecret('hunter2-token', KEY);
    expect(blob).not.toContain('hunter2');
    expect(decryptSecret(blob, KEY)).toBe('hunter2-token');
    expect(encryptSecret('hunter2-token', KEY)).not.toBe(blob);
  });
  it('rejects tampering and the wrong key', () => {
    const blob = encryptSecret('x', KEY);
    const parts = blob.split('.');
    parts[3] = Buffer.from('y').toString('base64url');
    expect(() => decryptSecret(parts.join('.'), KEY)).toThrow();
    expect(() => decryptSecret(blob, 'cd'.repeat(32))).toThrow();
  });
});
