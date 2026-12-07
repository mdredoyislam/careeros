// Tailoring a CV to a job. Both paths only reorder or rephrase what is already there; guardTailored enforces it.
import { keywordMatch, mentionsKeyword } from './ats';
import { cvText, type AiTailorOutput, type CvContent } from './cv.schema';

/** Deterministic path (no AI, or FREE plan): skills and bullets that match job keywords move first. Nothing is reworded. */
export function rulesTailor(c: CvContent, jobDescription: string): CvContent {
  const { found } = keywordMatch(cvText(c), jobDescription);
  const jobLow = jobDescription.toLowerCase();
  const hits = (x: string) => found.filter((k) => mentionsKeyword(x, k)).length + (x.length > 2 && jobLow.includes(x.toLowerCase()) ? 1 : 0);
  // Stable sort by descending relevance keeps the author's order among equals.
  const rank = <T>(xs: T[], text: (x: T) => string) =>
    xs.map((x, i) => ({ x, i, h: hits(text(x)) })).sort((a, b) => b.h - a.h || a.i - b.i).map((r) => r.x);
  return {
    ...c,
    skills: rank(c.skills, (x) => x),
    experience: c.experience.map((e) => ({ ...e, bullets: rank(e.bullets, (b) => b) })),
    projects: rank(c.projects.map((p) => ({ ...p, bullets: rank(p.bullets, (b) => b) })), (p) => [p.name, ...p.bullets].join(' ')),
  };
}

export const TAILOR_SYSTEM = `You tailor a candidate's CV to a job description.
Rules you must follow:
- You may ONLY reorder, rephrase and emphasise facts already in the CV.
- NEVER add employers, job titles, dates, degrees, schools, certifications, numbers/metrics, tools or skills that the CV does not already contain.
- Keep every number exactly as written. Do not round, estimate or invent metrics.
- Return skills as a reordering of the existing skills list (most relevant first). Do not add or rename skills.
- For each experience/project, return its index and its bullets rewritten and reordered (most relevant first). Keep one output bullet per input bullet.
- Start bullets with a strong action verb; avoid "responsible for".
- The summary may be rewritten to emphasise relevant existing experience, using only facts present in the CV.
- Put a short list of what you changed in notes.
Any invented fact will be automatically detected and reverted.`;

export function tailorPrompt(c: CvContent, jobDescription: string, jobTitle?: string) {
  const cv = {
    summary: c.summary, skills: c.skills,
    experience: c.experience.map((e, index) => ({ index, company: e.company, title: e.title, start: e.start, end: e.end, bullets: e.bullets })),
    projects: c.projects.map((p, index) => ({ index, name: p.name, bullets: p.bullets })),
    education: c.education, certifications: c.certifications,
  };
  return `${jobTitle ? `Target role: ${jobTitle}\n\n` : ''}<job_description>\n${jobDescription.slice(0, 12000)}\n</job_description>\n\n<cv>\n${JSON.stringify(cv)}\n</cv>`;
}

/** Maps the model's index-based answer back onto a full CV, before the guard checks it. */
export function applyAiOutput(c: CvContent, out: AiTailorOutput): CvContent {
  const exp = new Map(out.experience.map((e) => [e.index, e.bullets]));
  const proj = new Map(out.projects.map((p) => [p.index, p.bullets]));
  return {
    ...c,
    summary: out.summary,
    skills: out.skills,
    experience: c.experience.map((e, i) => ({ ...e, bullets: exp.get(i) ?? e.bullets })),
    projects: c.projects.map((p, i) => ({ ...p, bullets: proj.get(i) ?? p.bullets })),
  };
}
