import { extractKeywords, matchedKeywords, matchScore, templateCoverLetter, type CvContent } from './match';

const cv: CvContent = {
  basics: { name: 'Rina Das', headline: 'Full-stack developer' },
  skills: ['TypeScript', 'React', 'Node.js', { name: 'Data', keywords: ['PostgreSQL'] }],
  experience: [{ company: 'Pathao', title: 'Software Engineer', bullets: ['Built a GraphQL gateway serving 2M requests a day.', 'Mentored two juniors'] }],
};

describe('extractKeywords', () => {
  it('finds phrases and frequent words, without stopwords or boilerplate', () => {
    const k = extractKeywords('We are looking for a React developer. Strong TypeScript and Node.js experience required. React, React, Kubernetes. Machine learning is a plus.');
    expect(k).toEqual(expect.arrayContaining(['react', 'typescript', 'node.js', 'machine learning', 'kubernetes']));
    expect(k).not.toEqual(expect.arrayContaining(['we', 'experience', 'strong', 'learning']));
    expect(k[0]).toBe('machine learning'); // phrases first
  });

  it('is deterministic', () => {
    const t = 'Go, Rust, Python, Python, Docker';
    expect(extractKeywords(t)).toEqual(extractKeywords(t));
  });
});

describe('matchScore', () => {
  it('scores keyword overlap with skills and bullets, 0-100', () => {
    expect(matchedKeywords(['typescript', 'graphql', 'kubernetes', 'postgresql'], cv)).toEqual(['typescript', 'graphql', 'postgresql']);
    expect(matchScore(['typescript', 'graphql', 'kubernetes', 'postgresql'], cv)).toBe(75);
    expect(matchScore([], cv)).toBe(0);
    expect(matchScore(['cobol'], {})).toBe(0);
    expect(matchScore(['react', 'node.js'], cv)).toBe(100);
  });
});

describe('templateCoverLetter', () => {
  const letter = templateCoverLetter({ title: 'Frontend Engineer', company: 'Acme', keywords: ['react', 'typescript', 'kubernetes'] }, cv);

  it('names the role, the company and matching CV skills', () => {
    expect(letter).toContain('Frontend Engineer position at Acme');
    expect(letter).toContain('React and TypeScript');
    expect(letter).toContain('Software Engineer at Pathao');
    expect(letter).toMatch(/Rina Das$/);
  });

  it('never claims a skill or employer the CV lacks', () => {
    expect(letter).not.toMatch(/kubernetes/i);
    const bare = templateCoverLetter({ title: 'Analyst', company: 'Globex', keywords: ['sql'] }, { basics: { name: 'A B' } });
    expect(bare).toContain('Globex');
    expect(bare).not.toMatch(/worked as|sql/i);
  });

  it('lists only CV skills, not job-ad words the CV text happens to contain', () => {
    const l = templateCoverLetter({ title: 'Frontend Engineer', company: 'Acme', keywords: ['engineer', 'apps', 'react', 'frontend'] }, cv);
    expect(l).toMatch(/My experience with React matches/);
    expect(l).not.toMatch(/experience with [^.]*\b(engineer|apps|frontend)\b/i);
  });
});
