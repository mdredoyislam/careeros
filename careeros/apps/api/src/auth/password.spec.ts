import { hashPassword, verifyPassword } from './password';

describe('password hashing', () => {
  it('verifies the right password and rejects the wrong one', async () => {
    const h = await hashPassword('S3cret-pass!');
    expect(h.startsWith('scrypt$')).toBe(true);
    await expect(verifyPassword('S3cret-pass!', h)).resolves.toBe(true);
    await expect(verifyPassword('s3cret-pass!', h)).resolves.toBe(false);
  });
  it('salts every hash', async () => {
    expect(await hashPassword('same')).not.toEqual(await hashPassword('same'));
  });
  it('rejects malformed stored hashes', async () => {
    await expect(verifyPassword('x', 'plain-text')).resolves.toBe(false);
  });
});
