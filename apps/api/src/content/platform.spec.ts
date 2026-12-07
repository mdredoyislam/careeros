import { compose, countChars, fitToPlatform, normalizeHashtag, validatePost, X_URL_LENGTH } from './platform';

describe('countChars', () => {
  it('weights every URL as 23 on X only', () => {
    const url = 'https://example.org/' + 'a'.repeat(100);
    expect(countChars('X', `see ${url} now`)).toBe(4 + X_URL_LENGTH + 4);
    expect(countChars('X', 'www.example.org')).toBe(X_URL_LENGTH);
    expect(countChars('LINKEDIN', `see ${url}`)).toBe(4 + url.length);
  });
  it('counts code points, not UTF-16 units', () => {
    expect(countChars('X', '🚀🚀')).toBe(2);
  });
});

describe('validatePost', () => {
  it('enforces per-platform length', () => {
    expect(validatePost('X', 'a'.repeat(280))).toEqual([]);
    expect(validatePost('X', 'a'.repeat(281))[0]).toMatch(/280/);
    expect(validatePost('LINKEDIN', 'a'.repeat(3000))).toEqual([]);
    expect(validatePost('LINKEDIN', 'a'.repeat(3001))[0]).toMatch(/3000/);
    expect(validatePost('FACEBOOK', 'a'.repeat(63206))).toEqual([]);
    expect(validatePost('FACEBOOK', 'a'.repeat(63207))).toHaveLength(1);
  });
  it('counts hashtags toward the limit and caps their number', () => {
    expect(validatePost('X', 'a'.repeat(272), ['hello'])).toEqual([]); // 272 + 2 newlines + 6 = 280
    expect(validatePost('X', 'a'.repeat(273), ['hello'])).toHaveLength(1);
    expect(validatePost('X', 'hi', ['a', 'b', 'c', 'd'])[0]).toMatch(/at most 3 hashtags/);
    expect(validatePost('LINKEDIN', 'hi', ['a', 'b', 'c', 'd', 'e'])).toEqual([]);
  });
  it('rejects an empty body', () => {
    expect(validatePost('X', '   ')).toContain('Post body is empty');
  });
  it('lets a long URL fit on X', () => {
    expect(validatePost('X', 'a'.repeat(250) + ' https://x.org/' + 'p'.repeat(200))).toEqual([]);
  });
});

describe('compose / normalizeHashtag', () => {
  it('appends normalized hashtags', () => {
    expect(normalizeHashtag('#Open Source!')).toBe('OpenSource');
    expect(compose(' Body ', ['#a', 'b c', '!!'])).toBe('Body\n\n#a #bc');
  });
});

describe('fitToPlatform', () => {
  it('trims on a word boundary so the composed post fits', () => {
    const body = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
    const r = fitToPlatform('X', body, ['One', 'Two', 'Three', 'Four']);
    expect(r.hashtags).toEqual(['One', 'Two', 'Three']);
    expect(validatePost('X', r.body, r.hashtags)).toEqual([]);
    expect(r.body.endsWith('…')).toBe(true);
    expect(r.body).toMatch(/word\d+…$/);
  });
  it('leaves fitting posts alone', () => {
    expect(fitToPlatform('LINKEDIN', 'Hello', ['x'])).toEqual({ body: 'Hello', hashtags: ['x'] });
  });
});
