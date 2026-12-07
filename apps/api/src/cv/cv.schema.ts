import { z } from 'zod';

// Lenient on input (missing arrays/strings default to empty) so a half-filled editor can always save.
const s = (max = 300) => z.string().trim().max(max).default('');
const list = <T extends z.ZodType>(item: T, max = 50) => z.array(item).max(max).default([]);

export const cvContentSchema = z.object({
  basics: z.object({
    name: s(120), headline: s(160), email: s(254), phone: s(40), location: s(120), links: list(s(300), 10),
  }).default({ name: '', headline: '', email: '', phone: '', location: '', links: [] }),
  summary: s(2000),
  skills: list(s(60), 80),
  experience: list(z.object({
    company: s(120), title: s(120), start: s(40), end: s(40), location: s(120), bullets: list(s(500), 20),
  }), 30),
  education: list(z.object({ school: s(160), degree: s(160), start: s(40), end: s(40) }), 15),
  projects: list(z.object({ name: s(120), link: s(300), bullets: list(s(500), 15) }), 20),
  certifications: list(s(200), 30),
});

export type CvContent = z.infer<typeof cvContentSchema>;

export const emptyContent = (): CvContent => cvContentSchema.parse({});

export const TEMPLATES = ['classic', 'modern', 'compact'] as const;
export type CvTemplate = (typeof TEMPLATES)[number];

/** What the model may return: the same CV, rewritten. Kept constraint-free so structured output accepts it. */
export const aiTailorSchema = z.object({
  summary: z.string(),
  skills: z.array(z.string()),
  experience: z.array(z.object({ index: z.number().int(), bullets: z.array(z.string()) })),
  projects: z.array(z.object({ index: z.number().int(), bullets: z.array(z.string()) })),
  notes: z.array(z.string()),
});
export type AiTailorOutput = z.infer<typeof aiTailorSchema>;

/** Flattens a CV to plain text for keyword and length checks. */
export function cvText(c: CvContent): string {
  return [
    c.basics.name, c.basics.headline, c.basics.email, c.basics.phone, c.basics.location, ...c.basics.links,
    c.summary, c.skills.join(', '),
    ...c.experience.flatMap((e) => [`${e.title} ${e.company} ${e.location} ${e.start} ${e.end}`, ...e.bullets]),
    ...c.education.map((e) => `${e.degree} ${e.school} ${e.start} ${e.end}`),
    ...c.projects.flatMap((p) => [p.name, p.link, ...p.bullets]),
    ...c.certifications,
  ].filter(Boolean).join('\n');
}
