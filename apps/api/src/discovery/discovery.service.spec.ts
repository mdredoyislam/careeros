import { matchesLocation } from './discovery.service';
import { BOARD_RE } from './dto';

describe('matchesLocation', () => {
  it('matches substrings and lets worldwide remote roles through', () => {
    expect(matchesLocation({ location: 'Berlin, Germany', remote: false }, 'berlin')).toBe(true);
    expect(matchesLocation({ location: 'Hamburg', remote: false }, 'Berlin')).toBe(false);
    expect(matchesLocation({ location: 'Worldwide', remote: true }, 'Dhaka')).toBe(true);
    expect(matchesLocation({ location: null, remote: true }, 'Dhaka')).toBe(true);
    expect(matchesLocation({ location: 'USA only', remote: true }, 'Dhaka')).toBe(false);
  });
});

describe('BOARD_RE', () => {
  it.each(['greenhouse:acme', 'lever:beta-co', 'ashby:acme', 'workable:zego', 'rss:https://x.test/feed?a=1', 'RSS:http://x.test'])('accepts %s', (b) => expect(BOARD_RE.test(b)).toBe(true));
  it.each(['greenhouse:../x', 'lever:a b', 'rss:ftp://x', 'rss:javascript:alert(1)', 'workday:acme', 'greenhouse:', 'ashby:a/b', 'workable:a.b', `lever:${'a'.repeat(65)}`])('rejects %s', (b) =>
    expect(BOARD_RE.test(b)).toBe(false));
});
