import { atsScore, keywordMatch } from './ats';
import { cvContentSchema } from './cv.schema';
import { sample } from './cv.fixture';

describe('atsScore', () => {
  it('scores a strong CV highly and returns weighted checks', () => {
    const r = atsScore(sample());
    expect(r.score).toBeGreaterThanOrEqual(80);
    expect(r.score).toBeLessThanOrEqual(100);
    for (const c of r.checks) expect(c).toEqual(expect.objectContaining({ id: expect.any(String), label: expect.any(String), pass: expect.any(Boolean), weight: expect.any(Number), hint: expect.any(String) }));
    expect(r.checks.find((c) => c.id === 'sections')!.pass).toBe(true);
    expect(r.checks.find((c) => c.id === 'keywords')).toBeUndefined();
  });

  it('flags an empty CV on sections, contact and length', () => {
    const r = atsScore(cvContentSchema.parse({}));
    expect(r.score).toBeLessThan(30);
    for (const id of ['sections', 'contact', 'length', 'verbs', 'metrics']) expect(r.checks.find((c) => c.id === id)!.pass).toBe(false);
  });

  it('catches weak phrasing, missing numbers and placeholders', () => {
    const c = sample();
    c.experience[0].bullets = ['Responsible for the dashboard', 'Worked on tickets'];
    c.experience[1].bullets = ['Helped the team'];
    c.projects = [];
    c.basics.email = 'you@example.com';
    const r = atsScore(c);
    const by = (id: string) => r.checks.find((x) => x.id === id)!;
    expect(by('weak').pass).toBe(false);
    expect(by('weak').hint).toMatch(/Responsible for/);
    expect(by('metrics').pass).toBe(false);
    expect(by('placeholders').pass).toBe(false);
    expect(r.score).toBeLessThan(atsScore(sample()).score);
  });

  it('flags undated jobs and incomplete contact', () => {
    const c = sample();
    c.experience[1].start = '';
    c.basics.phone = '';
    const r = atsScore(c);
    expect(r.checks.find((x) => x.id === 'dates')!.pass).toBe(false);
    expect(r.checks.find((x) => x.id === 'contact')!.hint).toMatch(/phone/);
  });

  it('matches job keywords and lists the missing ones', () => {
    const jd = 'We need a React and TypeScript engineer. Kubernetes and GraphQL experience is a plus. You will use Docker daily.';
    const r = atsScore(sample(), jd);
    expect(r.keywords.found).toEqual(expect.arrayContaining(['React', 'TypeScript', 'Docker']));
    expect(r.keywords.missing).toEqual(expect.arrayContaining(['Kubernetes', 'GraphQL']));
    const kw = r.checks.find((x) => x.id === 'keywords')!;
    expect(kw.weight).toBe(20);
    expect(kw.pass).toBe(false);
    expect(kw.hint).toMatch(/Kubernetes/);
  });

  it('keywordMatch is empty without a job', () => {
    expect(keywordMatch('React', '')).toEqual({ found: [], missing: [] });
    expect(keywordMatch('React', null)).toEqual({ found: [], missing: [] });
  });
});
