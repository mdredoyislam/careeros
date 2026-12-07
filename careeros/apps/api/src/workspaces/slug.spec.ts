import { slugify } from './slug';

describe('slugify', () => {
  it('produces url-safe slugs', () => {
    expect(slugify("Rina's Workspace")).toBe('rinas-workspace');
    expect(slugify('  Hello   World__2026 ')).toBe('hello-world-2026');
    expect(slugify('!!!')).toBe('workspace');
    expect(slugify('x'.repeat(100))).toHaveLength(40);
  });
});
