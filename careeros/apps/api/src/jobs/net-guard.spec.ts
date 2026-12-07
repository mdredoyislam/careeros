import { assertPublicUrl, isPrivateIp, UnsafeUrlError } from './net-guard';

describe('isPrivateIp', () => {
  it.each([
    '127.0.0.1', '127.255.0.9', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '100.127.255.255', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1',
    '::ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', 'not-an-ip',
  ])('blocks %s', (ip) => expect(isPrivateIp(ip)).toBe(true));

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s', (ip) => expect(isPrivateIp(ip)).toBe(false),
  );
});

describe('assertPublicUrl', () => {
  const dns = (map: Record<string, string[]>) => async (h: string) => {
    if (!map[h]) throw new Error('ENOTFOUND');
    return map[h].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };

  it('allows public http(s) hosts and returns the vetted address', async () => {
    const r = await assertPublicUrl('https://jobs.example.com/x', dns({ 'jobs.example.com': ['93.184.216.34'] }));
    expect(r.address).toBe('93.184.216.34');
  });

  it.each([
    'ftp://example.com/file', 'file:///etc/passwd', 'gopher://x', 'javascript:alert(1)', 'not a url',
    'http://localhost:3000', 'http://api.localhost/', 'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data',
    'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://0x7f000001/', 'http://2130706433/', 'http://user:pw@example.com/',
  ])('rejects %s', async (u) => {
    await expect(assertPublicUrl(u, dns({ 'example.com': ['93.184.216.34'] }))).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it('rejects a hostname that resolves to a private address (and any mixed record set)', async () => {
    await expect(assertPublicUrl('http://evil.test/', dns({ 'evil.test': ['10.0.0.5'] }))).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl('http://mixed.test/', dns({ 'mixed.test': ['93.184.216.34', '127.0.0.1'] }))).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl('http://v6.test/', dns({ 'v6.test': ['fd00::1'] }))).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl('http://nx.test/', dns({}))).rejects.toBeInstanceOf(UnsafeUrlError);
  });
});
