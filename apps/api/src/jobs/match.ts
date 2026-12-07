// Deterministic keyword extraction, CV/job match scoring and the offline cover letter.
// No AI here, so results are reproducible, free, and testable.

/** The CV module's content shape (only what we read). Every field is optional: CVs are user-authored. */
export interface CvContent {
  basics?: { name?: string; headline?: string; email?: string; phone?: string; location?: string; links?: unknown[] };
  summary?: string;
  skills?: unknown[];
  experience?: { company?: string; title?: string; start?: string; end?: string; location?: string; bullets?: string[] }[];
  education?: unknown[];
  projects?: unknown[];
  certifications?: unknown[];
}

// Multi-word and punctuated terms that tokenising would split or mangle. Matched as phrases first.
const PHRASES = [
  'machine learning', 'deep learning', 'data science', 'data engineering', 'data analysis', 'computer vision', 'natural language processing',
  'project management', 'product management', 'customer service', 'customer success', 'unit testing', 'test automation', 'ci/cd',
  'rest api', 'graphql', 'next.js', 'node.js', 'react native', 'vue.js', 'nuxt.js', 'express.js', 'nest.js', 'asp.net', '.net', 'c++', 'c#',
  'objective-c', 'ruby on rails', 'spring boot', 'google cloud', 'microsoft excel', 'power bi', 'adobe photoshop', 'ui/ux', 'user research',
  'social media', 'content writing', 'seo', 'digital marketing', 'search engine optimization', 'agile', 'scrum', 'devops', 'big data',
  'supply chain', 'financial analysis', 'sql server', 'react.js', 'tailwind css', 'web design', 'graphic design', 'technical writing',
];

const STOP = new Set((
  'a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does ' +
  'doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just ' +
  'me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the ' +
  'their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who ' +
  'whom why will with would you your yours yourself yourselves ' +
  // Job-ad boilerplate that would otherwise dominate every posting.
  'job role position candidate candidates company team teams work working experience years year required requirements preferred ability ' +
  'skills skill strong excellent good great knowledge understanding responsibilities responsible including include includes etc plus must ' +
  'apply application opportunity looking join well new using use within across based help ensure provide support environment equal employer ' +
  'benefits salary salaries per day days week weeks month time full part level senior junior mid lead degree bachelor master related field ' +
  'please send email resume cv cover letter us our we offer offers offering one two three four five least minimum make makes making ' +
  'want need needs like will may might get able high highly building build built develop developing development'
).split(' '));

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Phrase match on boundaries that tolerate punctuation inside terms ("c++", ".net").
const hasPhrase = (text: string, p: string) => new RegExp(`(^|[^a-z0-9])${escapeRe(p)}(?![a-z0-9])`).test(text);

function tokens(text: string): string[] {
  return norm(text).match(/[a-z][a-z0-9+#.]*[a-z0-9+#]|[a-z]/g)?.map((t) => t.replace(/\.+$/, '')) ?? [];
}

/** Top keywords of a job description: known phrases first, then the most frequent meaningful words. */
export function extractKeywords(text: string, limit = 25): string[] {
  const t = norm(text);
  const found = PHRASES.filter((p) => hasPhrase(t, p));
  const counts = new Map<string, number>();
  for (const w of tokens(t)) {
    if (w.length < 2 || STOP.has(w) || /^\d/.test(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  // Drop words already covered by a phrase ("learning" from "machine learning").
  const inPhrase = new Set(found.flatMap((p) => p.split(/[ /]/)));
  const words = [...counts.entries()]
    .filter(([w]) => !inPhrase.has(w))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([w]) => w);
  return [...new Set([...found, ...words])].slice(0, limit);
}

const strings = (xs: unknown[] | undefined): string[] =>
  (xs ?? []).flatMap((x) => {
    if (typeof x === 'string') return [x];
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      // Skills may be grouped: { name: 'Frontend', keywords: ['React', ...] }.
      return [o.name, o.label, ...(Array.isArray(o.keywords) ? o.keywords : []), ...(Array.isArray(o.items) ? o.items : [])].filter((v): v is string => typeof v === 'string');
    }
    return [];
  });

export const cvSkills = (cv: CvContent) => strings(cv.skills).map((s) => s.trim()).filter(Boolean);

/** All CV text the score may draw on: skills, summary, headline and experience bullets. */
function cvCorpus(cv: CvContent): string {
  return norm([
    cv.basics?.headline, cv.summary, ...cvSkills(cv),
    ...(cv.experience ?? []).flatMap((e) => [e.title, ...(e.bullets ?? [])]),
    ...strings(cv.projects),
  ].filter((x): x is string => typeof x === 'string').join(' \n '));
}

/** Job keywords evidenced by the CV, in job-keyword order (most important first). */
export function matchedKeywords(jobKeywords: string[], cv: CvContent): string[] {
  const corpus = cvCorpus(cv);
  const words = new Set(tokens(corpus));
  return jobKeywords.filter((k) => (k.includes(' ') || /[^a-z0-9]/.test(k) ? hasPhrase(corpus, k) : words.has(k)));
}

/** 0-100: share of the job's keywords the CV evidences. */
export function matchScore(jobKeywords: string[], cv: CvContent): number {
  if (!jobKeywords.length) return 0;
  return Math.round((100 * matchedKeywords(jobKeywords, cv).length) / jobKeywords.length);
}

/** Shows a keyword the way the CV writes it ("TypeScript", not "typescript") when the CV lists it as a skill. */
function display(k: string, cv: CvContent) {
  return cvSkills(cv).find((s) => norm(s) === k) ?? k;
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Offline cover letter. Every claim comes from the CV or the job ad; it names no employer, title or skill the
 * CV does not contain, so it is safe to send without AI fact-checking.
 */
export function templateCoverLetter(job: { title: string; company: string; keywords: string[] }, cv: CvContent): string {
  const name = cv.basics?.name?.trim();
  // Only keywords the CV lists as skills: words like "engineer" or "apps" also match the CV text but aren't skills.
  const skillSet = new Set(cvSkills(cv).map(norm));
  const top = matchedKeywords(job.keywords, cv).filter((k) => skillSet.has(k)).slice(0, 4).map((k) => display(k, cv));
  const skills = top.length ? top : cvSkills(cv).slice(0, 3);
  const recent = (cv.experience ?? []).find((e) => e.company?.trim() && e.title?.trim());
  const bullet = recent?.bullets?.find((b) => b.trim().length > 10)?.trim().replace(/\.$/, '');

  const paras = [
    `Dear ${job.company} hiring team,`,
    `I am writing to apply for the ${job.title} position at ${job.company}.${cv.basics?.headline ? ` I am a ${lowerFirst(cv.basics.headline.trim().replace(/\.$/, ''))}.` : ''}`,
  ];
  if (recent) paras.push(`Most recently I worked as ${recent.title!.trim()} at ${recent.company!.trim()}${bullet ? `, where I ${lowerFirst(bullet)}` : ''}.`);
  if (skills.length) paras.push(`My experience with ${list(skills)} ${top.length ? 'matches what you are looking for in this role' : 'is something I would bring to the team'}.`);
  paras.push(`I would welcome the chance to discuss how I can contribute to ${job.company}. Thank you for your time and consideration.`);
  paras.push(`Sincerely,\n${name || ''}`.trim());
  return paras.join('\n\n');
}
