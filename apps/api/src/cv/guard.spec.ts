import { sample } from './cv.fixture';
import { guardTailored, unsupported } from './guard';
import { rulesTailor } from './tailor';

describe('guardTailored', () => {
  it('passes a pure rephrase and reorder through unchanged', () => {
    const src = sample();
    const cand = structuredClone(src);
    cand.skills = ['React', 'TypeScript', 'Docker', 'PostgreSQL', 'Node.js', 'Figma'];
    cand.experience[0].bullets = [
      'Cut page load time by 38% through bundle splitting and API response caching',
      ...src.experience[0].bullets.filter((b) => !b.startsWith('Cut')),
    ];
    const { content, reverted } = guardTailored(src, cand);
    expect(reverted).toEqual([]);
    expect(content.skills).toEqual(cand.skills);
    expect(content.experience[0].bullets[0]).toBe(cand.experience[0].bullets[0]);
  });

  it('reverts a bullet that introduces a new number to the original', () => {
    const src = sample();
    const cand = structuredClone(src);
    cand.experience[0].bullets[1] = 'Cut page load time by 65% by splitting bundles and caching API responses';
    const { content, reverted } = guardTailored(src, cand);
    expect(content.experience[0].bullets).toContain(src.experience[0].bullets[1]);
    expect(content.experience[0].bullets.join(' ')).not.toMatch(/65/);
    expect(reverted[0]).toMatch(/new number "65"/);
  });

  it('reverts a bullet that claims a skill the CV never mentions', () => {
    const src = sample();
    const cand = structuredClone(src);
    cand.experience[1].bullets[0] = 'Shipped the rider onboarding flow on Kubernetes used by 120,000 riders across 8 cities';
    const { content, reverted } = guardTailored(src, cand);
    expect(content.experience[1].bullets[0]).toBe(src.experience[1].bullets[0]);
    expect(reverted.join(' ')).toMatch(/Kubernetes/);
  });

  it('strips invented skills, employers, projects and restores factual fields', () => {
    const src = sample();
    const cand = structuredClone(src);
    cand.skills = ['GraphQL', 'React', 'Kubernetes'];
    cand.experience.push({ company: 'Google', title: 'Staff Engineer', start: '2018', end: '2019', location: '', bullets: ['Built search'] });
    cand.experience[0].start = 'Jan 2019';
    cand.education[0].degree = 'MSc in Computer Science';
    cand.projects.push({ name: 'Fake App', link: '', bullets: ['Built it'] });
    cand.certifications.push('CKA');
    const { content, reverted } = guardTailored(src, cand);
    expect(content.skills[0]).toBe('React');
    expect(content.skills).not.toContain('GraphQL');
    expect(content.skills).not.toContain('Kubernetes');
    expect([...content.skills].sort()).toEqual([...src.skills].sort());
    expect(content.experience.map((e) => e.company)).toEqual(['bKash', 'Pathao']);
    expect(content.experience[0].start).toBe('Jan 2023');
    expect(content.education).toEqual(src.education);
    expect(content.certifications).toEqual(src.certifications);
    expect(content.projects.map((p) => p.name)).toEqual(['Taka Tracker']);
    expect(reverted.length).toBeGreaterThanOrEqual(4);
  });

  it('drops a bullet with no source and never loses an original bullet', () => {
    const src = sample();
    const cand = structuredClone(src);
    cand.experience[0].bullets = ['Organised quarterly hackathons for everyone', src.experience[0].bullets[2]];
    const { content } = guardTailored(src, cand);
    expect(content.experience[0].bullets[0]).toBe(src.experience[0].bullets[2]);
    expect([...content.experience[0].bullets].sort()).toEqual([...src.experience[0].bullets].sort());
  });

  it('reverts a summary that invents an employer name or year count', () => {
    const src = sample();
    const cand = structuredClone(src);
    cand.summary = 'Frontend engineer with 9 years at Microsoft building React products.';
    const { content, reverted } = guardTailored(src, cand);
    expect(content.summary).toBe(src.summary);
    expect(reverted[0]).toMatch(/Summary/);
  });

  it('unsupported() explains what is new', () => {
    const all = 'Built React apps for 3 teams at bKash';
    expect(unsupported('Built React apps for 3 teams', all, all)).toBeNull();
    expect(unsupported('Built React apps for 4 teams', all, all)).toMatch(/number/);
    expect(unsupported('Built Vue apps for 3 teams', all, all)).toMatch(/skill "Vue"/);
    expect(unsupported('Built React apps at Amazon', all, all)).toMatch(/name "Amazon"/);
  });
});

describe('rulesTailor', () => {
  const jd = 'Hiring a TypeScript and React engineer with Node.js; mentoring juniors is a plus.';

  it('moves matching skills and bullets first and adds nothing', () => {
    const src = sample();
    const out = rulesTailor(src, jd);
    expect(out.skills.slice(0, 3)).toEqual(['React', 'TypeScript', 'Node.js']);
    expect([...out.skills].sort()).toEqual([...src.skills].sort());
    expect(out.experience.map((e) => e.company)).toEqual(['bKash', 'Pathao']);
    expect(out.experience[1].bullets[0]).toMatch(/React/);
    expect(guardTailored(src, out).reverted).toEqual([]);
  });

  it('is stable when nothing matches', () => {
    const src = sample();
    expect(rulesTailor(src, 'Looking for a pastry chef with croissant experience').skills).toEqual(src.skills);
  });
});
