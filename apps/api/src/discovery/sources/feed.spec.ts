import { atom, rss } from '../fixtures';
import { parseFeed } from './feed';

describe('parseFeed', () => {
  it('parses RSS 2.0 items, unwrapping CDATA and stripping markup', () => {
    const items = parseFeed(rss);
    expect(items).toHaveLength(2); // the empty-title item is dropped
    expect(items[0]).toEqual({
      title: 'React Engineer (Remote)', link: 'https://feed.test/jobs/1', id: 'job-1', published: 'Mon, 30 Nov 2026 09:00:00 GMT',
      summary: 'Work with React & Node', author: 'Feedly Co',
    });
    expect(items[0].summary).not.toMatch(/[<>]/);
    expect(items[1]).toMatchObject({ title: 'Python Developer', id: null, author: null, summary: 'Django stack' });
  });

  it('parses Atom entries, preferring the alternate link and author name', () => {
    const items = parseFeed(atom);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      title: 'Staff React Engineer & Lead', link: 'https://atom.test/jobs/1', id: 'urn:uuid:1', published: '2026-11-29T08:00:00Z',
      summary: 'React and design systems', author: 'Atom Labs',
    });
    expect(items[1]).toMatchObject({ link: 'https://atom.test/jobs/2', summary: 'SQL', author: null });
  });

  it('returns nothing for non-feeds and ignores commented-out items', () => {
    expect(parseFeed('<html><body>nope</body></html>')).toEqual([]);
    expect(parseFeed('<rss><channel><!-- <item><title>Hidden</title></item> --></channel></rss>')).toEqual([]);
  });
});
