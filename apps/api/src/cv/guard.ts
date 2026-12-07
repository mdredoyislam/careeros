// Fact guard for tailored CVs. The model may reorder, rephrase and emphasise; it may never invent.
// Everything factual (employers, titles, dates, schools, certifications, links) is copied from the source,
// and any rewritten text that mentions a number, skill or proper noun the source lacks is reverted.
import { keywordMatch } from './ats';
import { cvText, type CvContent } from './cv.schema';

export interface GuardResult { content: CvContent; reverted: string[] }

const norm = (x: string) => x.trim().toLowerCase().replace(/\s+/g, ' ');
const numbers = (x: string) => (x.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));
const STOP = new Set('a an and the of to in for on with by at from as is was were be our their its into over under via using per'.split(' '));
const tokens = (x: string) => new Set(norm(x).split(/[^a-z0-9+#.]+/).filter((t) => t.length > 1 && !STOP.has(t)));

function similarity(a: string, b: string) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  return both / (A.size + B.size - both);
}

/** Capitalised words after the first word: likely names of employers, products or places. */
function properNouns(x: string) {
  return x.split(/\s+/).slice(1).map((w) => w.replace(/^[^\w]+|[^\w+#]+$/g, '')).filter((w) => /^[A-Z]/.test(w) && w.length > 1);
}

/**
 * Why `text` is not supported by `scope` (the source text it may draw facts from), or null if it is.
 * `cvAll` is the whole source CV, used for skills and proper nouns that may legitimately appear anywhere.
 */
export function unsupported(text: string, scope: string, cvAll: string): string | null {
  const known = new Set(numbers(scope));
  const newNum = numbers(text).find((n) => !known.has(n));
  if (newNum) return `new number "${newNum}"`;
  const newSkill = keywordMatch(cvAll, text).missing[0];
  if (newSkill) return `new skill "${newSkill}"`;
  const lowAll = cvAll.toLowerCase();
  const newName = properNouns(text).find((w) => !lowAll.includes(w.toLowerCase()));
  if (newName) return `new name "${newName}"`;
  return null;
}

/** Each candidate bullet is matched to its closest unused source bullet; unsupported rewrites fall back to that original. */
function guardBullets(src: string[], cand: string[], scope: string, cvAll: string, where: string, reverted: string[]) {
  const used = new Set<number>();
  const out: string[] = [];
  for (const b of cand.map((x) => x.trim()).filter(Boolean)) {
    let best = -1, bestSim = 0;
    src.forEach((s, i) => {
      if (used.has(i)) return;
      const sim = norm(s) === norm(b) ? 1 : similarity(s, b);
      if (sim > bestSim) { best = i; bestSim = sim; }
    });
    // A bullet that resembles nothing in the source is new content, not a rephrase.
    if (best < 0 || bestSim < 0.15) { reverted.push(`${where}: dropped a bullet with no source ("${b.slice(0, 60)}")`); continue; }
    used.add(best);
    const why = norm(b) === norm(src[best]) ? null : unsupported(b, scope, cvAll);
    if (why) reverted.push(`${where}: kept the original bullet (${why})`);
    out.push(why ? src[best] : b);
  }
  // Never lose a source bullet: unmatched originals go to the end.
  src.forEach((s, i) => { if (!used.has(i)) out.push(s); });
  return out;
}

const entryKey = (e: { company: string; title: string }) => `${norm(e.company)}|${norm(e.title)}`;

export function guardTailored(source: CvContent, candidate: CvContent): GuardResult {
  const reverted: string[] = [];
  const cvAll = cvText(source);

  let summary = candidate.summary.trim() || source.summary;
  const sWhy = summary === source.summary ? null : unsupported(summary, cvAll, cvAll);
  if (sWhy) { reverted.push(`Summary: kept the original (${sWhy})`); summary = source.summary; }

  // Skills: reorder only. Unknown skills are stripped; omitted ones are restored at the end.
  const srcSkills = new Map(source.skills.map((x) => [norm(x), x]));
  const skills: string[] = [];
  for (const x of candidate.skills) {
    const hit = srcSkills.get(norm(x));
    if (!hit) { reverted.push(`Skills: removed "${x}" (not in the source CV)`); continue; }
    if (!skills.includes(hit)) skills.push(hit);
  }
  for (const x of source.skills) if (!skills.includes(x)) skills.push(x);

  // Experience: entries are identified by company + title; their facts always come from the source,
  // and the source chronology is kept. Only bullets are rewritten or reordered.
  const srcExp = new Map(source.experience.map((e, i) => [entryKey(e), i]));
  const bulletsFor = new Map<number, string[]>();
  for (const e of candidate.experience) {
    const i = srcExp.get(entryKey(e));
    if (i === undefined) { reverted.push(`Experience: removed "${e.title} at ${e.company}" (not in the source CV)`); continue; }
    if (!bulletsFor.has(i)) bulletsFor.set(i, e.bullets);
  }
  const experience = source.experience.map((s, i) => {
    const cand = bulletsFor.get(i);
    if (!cand) return s;
    const scope = [s.company, s.title, s.start, s.end, s.location, ...s.bullets].join('\n');
    return { ...s, bullets: guardBullets(s.bullets, cand, scope, cvAll, `${s.title} at ${s.company}`, reverted) };
  });

  const srcProj = new Map(source.projects.map((p, i) => [norm(p.name), i]));
  const pSeen = new Set<number>();
  const projects: CvContent['projects'] = [];
  for (const p of candidate.projects) {
    const i = srcProj.get(norm(p.name));
    if (i === undefined) { reverted.push(`Projects: removed "${p.name}" (not in the source CV)`); continue; }
    if (pSeen.has(i)) continue;
    pSeen.add(i);
    const s = source.projects[i];
    projects.push({ ...s, bullets: guardBullets(s.bullets, p.bullets, [s.name, s.link, ...s.bullets].join('\n'), cvAll, s.name, reverted) });
  }
  source.projects.forEach((p, i) => { if (!pSeen.has(i)) projects.push(p); });

  return {
    content: {
      basics: source.basics, summary, skills, experience, projects,
      education: source.education, certifications: source.certifications,
    },
    reverted,
  };
}
