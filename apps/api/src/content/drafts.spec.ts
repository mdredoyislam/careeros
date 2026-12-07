import { hashtagsFrom, inventedNumbers, ruleDrafts, TONES } from './drafts';
import { validatePost } from './platform';
import { postReady } from './templates';

describe('ruleDrafts', () => {
  const facts = ['shipped the onboarding redesign', 'cut signup time from 4 minutes to 90 seconds'];
  it('returns 1-3 valid variants for every platform and tone', () => {
    for (const platform of ['X', 'LINKEDIN', 'FACEBOOK'] as const) {
      for (const tone of TONES) {
        const v = ruleDrafts({ platform, tone, topic: 'Leading the onboarding redesign at work', facts });
        expect(v.length).toBeGreaterThanOrEqual(1);
        expect(v.length).toBeLessThanOrEqual(3);
        for (const d of v) {
          expect(validatePost(platform, d.body, d.hashtags)).toEqual([]);
          expect(d.source).toBe('rules');
        }
      }
    }
  });
  it('is deterministic', () => {
    const i = { platform: 'LINKEDIN' as const, tone: 'friendly' as const, topic: 'my first open source PR', facts };
    expect(ruleDrafts(i)).toEqual(ruleDrafts(i));
  });
  it('fits X even with very long facts', () => {
    const long = ['x'.repeat(250), 'y'.repeat(250)];
    for (const d of ruleDrafts({ platform: 'X', tone: 'professional', topic: 'a long topic about things', facts: long })) {
      expect(validatePost('X', d.body, d.hashtags)).toEqual([]);
    }
  });
  it('never introduces numbers the user did not give', () => {
    for (const tone of TONES) {
      for (const d of ruleDrafts({ platform: 'LINKEDIN', tone, topic: 'Career change into data engineering', facts: [] })) {
        expect(inventedNumbers(d.body, ['Career change into data engineering'])).toEqual([]);
      }
    }
  });
});

describe('hashtagsFrom / inventedNumbers', () => {
  it('builds hashtags from distinctive topic words', () => {
    expect(hashtagsFrom('The future of remote work in 2027', 3)).toEqual(['Future', 'Remote', 'Work']);
  });
  it('flags numbers absent from the sources', () => {
    expect(inventedNumbers('Grew revenue 40% across 3 teams', ['3 teams'])).toEqual(['40']);
    expect(inventedNumbers('Cut it to 90 seconds', ['from 4 minutes to 90 seconds'])).toEqual([]);
  });
});

describe('postReady email', () => {
  it('escapes user content and never claims the post was published', () => {
    const m = postReady({ name: 'Rina <b>', workspace: 'W & Co', platform: 'X', body: '<script>alert(1)</script>', hashtags: ['tag'], url: 'http://localhost:3000/w/1/content' });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(m.html).toContain('W &amp; Co');
    expect(m.html).toContain('#tag');
    expect(m.text).toContain('has not published');
    expect(m.subject).toMatch(/Ready to post on X/);
  });
});
