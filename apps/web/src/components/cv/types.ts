// Client-side mirror of apps/api/src/cv/cv.schema.ts plus the API response shapes.

export interface CvBasics { name: string; headline: string; email: string; phone: string; location: string; links: string[] }
export interface CvExperience { company: string; title: string; start: string; end: string; location: string; bullets: string[] }
export interface CvEducation { school: string; degree: string; start: string; end: string }
export interface CvProject { name: string; link: string; bullets: string[] }
export interface CvContent {
  basics: CvBasics; summary: string; skills: string[];
  experience: CvExperience[]; education: CvEducation[]; projects: CvProject[]; certifications: string[];
}

export const TEMPLATES = [
  { id: 'classic', label: 'Classic', hint: 'Serif headings, generous spacing' },
  { id: 'modern', label: 'Modern', hint: 'Clean sans-serif with an accent rule' },
  { id: 'compact', label: 'Compact', hint: 'Tighter spacing to fit one page' },
] as const;
export type CvTemplate = (typeof TEMPLATES)[number]['id'];

export type CvSource = 'MANUAL' | 'AI_TAILORED' | 'RULES_TAILORED';

export interface VersionBrief {
  id: string; number: number; atsScore: number | null; source: CvSource; jobTitle: string | null; note: string | null;
  createdAt: string; createdBy?: { id: string; name: string };
}
export interface CvVersion extends VersionBrief { content: CvContent }
export interface CvSummary {
  id: string; title: string; template: CvTemplate; updatedAt: string; createdAt: string;
  createdBy: { id: string; name: string }; versionCount: number;
  latest: { number: number; atsScore: number | null; source: CvSource; createdAt: string } | null;
}
export interface CvDetail { id: string; title: string; template: CvTemplate; updatedAt: string; latest: CvVersion }

export interface AtsCheck { id: string; label: string; pass: boolean; weight: number; hint: string }
export interface AtsResult { version: number; score: number; checks: AtsCheck[]; keywords: { found: string[]; missing: string[] }; words: number }

export interface TailorResult {
  source: 'AI_TAILORED' | 'RULES_TAILORED'; baseVersion: number; content: CvContent; notes: string[]; reverted: string[];
  before: number; after: number; keywords: { found: string[]; missing: string[] }; version: number | null;
}

export const emptyContent = (): CvContent => ({
  basics: { name: '', headline: '', email: '', phone: '', location: '', links: [] },
  summary: '', skills: [], experience: [], education: [], projects: [], certifications: [],
});

/** Fills missing fields so the editor never trips over a partial object. */
export function normalize(c: Partial<CvContent> | null | undefined): CvContent {
  const e = emptyContent();
  return { ...e, ...c, basics: { ...e.basics, ...c?.basics } } as CvContent;
}

export const SOURCE_LABEL: Record<CvSource, string> = { MANUAL: 'Manual', AI_TAILORED: 'AI tailored', RULES_TAILORED: 'Rules tailored' };
export const sourceTone = (s: CvSource) => (s === 'AI_TAILORED' ? 'brand' : s === 'RULES_TAILORED' ? 'success' : 'default') as 'brand' | 'success' | 'default';

export interface Change { section: string; kind: 'reordered' | 'rewritten' | 'summary'; before?: string; after: string }

/** What tailoring changed, for the review step. Facts can't change (the API guards them), so only order and wording are compared. */
export function diffContent(a: CvContent, b: CvContent): Change[] {
  const out: Change[] = [];
  if (a.summary.trim() !== b.summary.trim()) out.push({ section: 'Summary', kind: 'summary', before: a.summary, after: b.summary });
  if (a.skills.join('|') !== b.skills.join('|')) out.push({ section: 'Skills', kind: 'reordered', before: a.skills.join(', '), after: b.skills.join(', ') });
  const bullets = (section: string, x: string[], y: string[]) => {
    const old = new Set(x);
    const rewritten = y.filter((s) => !old.has(s));
    for (const s of rewritten) out.push({ section, kind: 'rewritten', after: s });
    if (!rewritten.length && x.join('|') !== y.join('|')) out.push({ section, kind: 'reordered', before: x[0], after: y[0] ?? '' });
  };
  for (const e of b.experience) {
    const src = a.experience.find((x) => x.company === e.company && x.title === e.title);
    if (src) bullets(`${e.title} · ${e.company}`, src.bullets, e.bullets);
  }
  for (const p of b.projects) {
    const src = a.projects.find((x) => x.name === p.name);
    if (src) bullets(p.name, src.bullets, p.bullets);
  }
  if (a.projects.map((p) => p.name).join('|') !== b.projects.map((p) => p.name).join('|')) {
    out.push({ section: 'Projects', kind: 'reordered', after: b.projects.map((p) => p.name).join(', ') });
  }
  return out;
}

export const dateRange = (s: string, e: string) => [s, e].filter((x) => x.trim()).join(' – ');
