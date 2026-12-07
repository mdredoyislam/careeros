// "Write with AI" in the CV editor: polish a summary or a list of bullets from what the user already wrote.
// Only facts in the CV may appear in the result; unsupported() rejects anything new.
import { z } from 'zod';
import { unsupported } from './guard';
import { cvText, type CvContent } from './cv.schema';

export const WRITE_TARGETS = ['summary', 'experience', 'project'] as const;
export type WriteTarget = (typeof WRITE_TARGETS)[number];

export const aiWriteSchema = z.object({ summary: z.string(), bullets: z.array(z.string()) });

export const WRITE_SYSTEM = `You improve wording in a candidate's CV.
Rules you must follow:
- Use ONLY facts already present in the CV JSON you are given. Never add employers, titles, dates, tools, skills, numbers or metrics that are not there.
- Keep every number exactly as written.
- Bullets: one output bullet per input bullet (same order), each starting with a strong action verb, concise (max ~30 words), no "responsible for".
- Summary: 2-3 sentences, first person implied (no "I"), grounded in the CV's experience and skills.
- Return JSON: {"summary": "...", "bullets": ["..."]}. Leave the field you were not asked for empty.
Any invented fact is detected automatically and the original text is kept.`;

export function writePrompt(c: CvContent, target: WriteTarget, index?: number): string {
  if (target === 'summary') {
    return `Write a stronger summary.\n<cv>\n${JSON.stringify({ basics: { headline: c.basics.headline }, summary: c.summary, skills: c.skills, experience: c.experience, projects: c.projects, education: c.education })}\n</cv>`;
  }
  const item = target === 'experience' ? c.experience[index!] : c.projects[index!];
  return `Rewrite these bullets.\n<entry>\n${JSON.stringify(item)}\n</entry>\n<skills>${JSON.stringify(c.skills)}</skills>`;
}

export interface WriteResult { summary?: string; bullets?: string[]; kept: string[] }

/** Applies the guard: every rewritten line with a new fact is replaced by the user's original line. */
export function guardWrite(c: CvContent, target: WriteTarget, index: number | undefined, out: z.infer<typeof aiWriteSchema>): WriteResult {
  const all = cvText(c);
  const kept: string[] = [];
  if (target === 'summary') {
    const s = out.summary.trim();
    const why = s ? unsupported(s, all, all) : 'empty answer';
    if (why) kept.push(`Summary: kept yours (${why})`);
    return { summary: why ? c.summary : s, kept };
  }
  const e = target === 'experience' ? c.experience[index!] : c.projects[index!];
  const scope = JSON.stringify(e);
  const src = e.bullets;
  const bullets = src.map((orig, i) => {
    const b = (out.bullets[i] ?? '').trim();
    if (!b) return orig;
    const why = unsupported(b, `${scope}\n${all}`, all);
    if (why) { kept.push(`Bullet ${i + 1}: kept yours (${why})`); return orig; }
    return b;
  });
  return { bullets, kept };
}
