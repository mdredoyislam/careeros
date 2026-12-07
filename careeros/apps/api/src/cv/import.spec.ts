import { emptyContent } from './cv.schema';
import { better, extractText, fitSchema, importGuard, mergeImport, rulesParse } from './import';

const SAMPLE = `Rahim Uddin
Senior Backend Engineer
rahim.uddin@example.org | +880 1712 345678 | Dhaka, Bangladesh
linkedin.com/in/rahim-uddin · github.com/rahimu

Summary
Backend engineer with 6 years building payment APIs in Node.js and PostgreSQL.

Skills
Node.js, TypeScript, PostgreSQL, Redis
Docker; AWS

Experience
Senior Backend Engineer | bKash | Dhaka
Jan 2021 – Present
• Led the move of the settlement service to NestJS, cutting p95 latency by 40%
• Built a Redis rate limiter used by 12 internal teams
Backend Engineer at Pathao
2018 - 2020
- Wrote the driver payout API
  handling daily settlements

Education
BSc in Computer Science and Engineering
BUET
2014 - 2018

Projects
Ledgerly | github.com/rahimu/ledgerly
• Open-source double-entry ledger in TypeScript

Certifications
AWS Certified Developer – Associate`;

describe('rulesParse', () => {
  const c = rulesParse(SAMPLE);

  it('reads contact details', () => {
    expect(c.basics.name).toBe('Rahim Uddin');
    expect(c.basics.headline).toBe('Senior Backend Engineer');
    expect(c.basics.email).toBe('rahim.uddin@example.org');
    expect(c.basics.phone).toBe('+880 1712 345678');
    expect(c.basics.location).toBe('Dhaka, Bangladesh');
    expect(c.basics.links).toEqual(expect.arrayContaining(['linkedin.com/in/rahim-uddin', 'github.com/rahimu']));
  });

  it('splits sections', () => {
    expect(c.summary).toMatch(/^Backend engineer with 6 years/);
    expect(c.skills).toEqual(['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'Docker', 'AWS']);
    expect(c.certifications).toEqual(['AWS Certified Developer – Associate']);
  });

  it('reads jobs with dates and bullets, joining wrapped lines', () => {
    expect(c.experience).toHaveLength(2);
    expect(c.experience[0]).toMatchObject({ title: 'Senior Backend Engineer', company: 'bKash', location: 'Dhaka', start: 'Jan 2021', end: 'Present' });
    expect(c.experience[0].bullets).toHaveLength(2);
    expect(c.experience[1]).toMatchObject({ title: 'Backend Engineer', company: 'Pathao', start: '2018', end: '2020' });
    expect(c.experience[1].bullets).toEqual(['Wrote the driver payout API handling daily settlements']);
  });

  it('reads education and projects', () => {
    expect(c.education[0]).toMatchObject({ degree: 'BSc in Computer Science and Engineering', school: 'BUET', start: '2014', end: '2018' });
    expect(c.projects[0]).toMatchObject({ name: 'Ledgerly', link: 'github.com/rahimu/ledgerly' });
  });

  it('never throws on junk', () => {
    expect(() => rulesParse('x'.repeat(5000))).not.toThrow();
    expect(rulesParse('').experience).toEqual([]);
  });
});

describe('importGuard', () => {
  const base = rulesParse(SAMPLE);

  it('keeps what the text supports', () => {
    const { content, dropped } = importGuard(SAMPLE, base);
    expect(dropped).toEqual([]);
    expect(content).toEqual(base);
  });

  it('drops invented employers, dates, skills, numbers and links', () => {
    const fake = structuredClone(base);
    fake.experience.push({ company: 'Google', title: 'Staff Engineer', start: '2015', end: '2017', location: '', bullets: ['Scaled search to 900 million users'] });
    fake.skills.push('Kubernetes');
    fake.experience[0].bullets[0] = 'Led the settlement move, cutting latency by 75%';
    fake.basics.links.push('https://evil.example.com/me');
    fake.summary = 'Backend engineer with 10 years of Kubernetes experience.';
    const { content, dropped } = importGuard(SAMPLE, fake);
    expect(content.experience).toHaveLength(2);
    expect(content.skills).not.toContain('Kubernetes');
    expect(content.experience[0].bullets).toHaveLength(1);
    expect(content.basics.links).not.toContain('https://evil.example.com/me');
    expect(content.summary).toBe('');
    expect(dropped.length).toBeGreaterThanOrEqual(5);
  });

  it('accepts a phone formatted differently', () => {
    const c = structuredClone(base);
    c.basics.phone = '+8801712345678';
    expect(importGuard(SAMPLE, c).content.basics.phone).toBe('+8801712345678');
  });
});

describe('fitSchema / better / mergeImport', () => {
  it('clamps long model output instead of rejecting it', () => {
    const c = fitSchema({
      basics: { name: 'N'.repeat(500), headline: '', email: '', phone: '', location: '', links: [] },
      summary: '', skills: Array(200).fill('x'), experience: [], education: [], projects: [], certifications: [],
    });
    expect(c.basics.name).toHaveLength(120);
    expect(c.skills).toHaveLength(80);
  });

  it('falls back to rules when the AI found much less', () => {
    const rules = rulesParse(SAMPLE);
    expect(better(emptyContent(), rules)).toBe(rules);
    expect(better(rules, emptyContent())).toBe(rules);
    expect(better(null, rules)).toBe(rules);
  });

  it('replaces sections the file has and keeps the rest', () => {
    const old = rulesParse(SAMPLE);
    const imp = emptyContent();
    imp.basics.name = 'Rahim U.';
    imp.skills = ['Go'];
    const { content, kept } = mergeImport(old, imp);
    expect(content.basics.name).toBe('Rahim U.');
    expect(content.skills).toEqual(['Go']);
    expect(content.experience).toEqual(old.experience);
    expect(kept).toEqual(expect.arrayContaining(['experience', 'education', 'summary', 'email']));
  });
});

describe('extractText', () => {
  const file = (buffer: Buffer, originalname: string, mimetype = 'application/octet-stream') => ({ buffer, originalname, mimetype, size: buffer.length });

  it('reads plain text', async () => {
    const r = await extractText(file(Buffer.from(SAMPLE), 'cv.txt', 'text/plain'));
    expect(r.kind).toBe('text');
    expect(r.text).toContain('Rahim Uddin');
  });

  it('rejects unknown, binary, old .doc, empty and oversized files', async () => {
    await expect(extractText(file(Buffer.from('MZ\0\0'), 'cv.exe'))).rejects.toThrow(/PDF, Word/);
    await expect(extractText(file(Buffer.from('a\0b'.repeat(30)), 'cv.txt', 'text/plain'))).rejects.toThrow(/binary/);
    await expect(extractText(file(Buffer.from('\xd0\xcf\x11\xe0'), 'cv.doc'))).rejects.toThrow(/\.docx or PDF/);
    await expect(extractText(file(Buffer.alloc(0), 'cv.txt'))).rejects.toThrow(/empty/);
    await expect(extractText({ ...file(Buffer.from('x'), 'cv.txt'), size: 6 * 1024 * 1024 })).rejects.toThrow(/5 MB/);
    await expect(extractText(file(Buffer.from('too short'), 'cv.txt', 'text/plain'))).rejects.toThrow(/No text/);
  });

  it('does not trust a .pdf name on a non-PDF', async () => {
    await expect(extractText(file(Buffer.from('hello'.repeat(20)), 'cv.pdf', 'application/pdf'))).rejects.toThrow(/PDF, Word/);
  });
});
