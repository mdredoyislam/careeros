'use client';

import { ArrowDown, ArrowUp, Plus, Sparkles, Trash2 } from 'lucide-react';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input, Label } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import type { CvContent } from './types';

const textareaCls = 'flex w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-50';

export function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea className={cn(textareaCls, className)} {...props} />;
}

function Field({ id, label, className, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...props} />
    </div>
  );
}

/** One line per item; blank lines are dropped on save. */
function LinesField({ id, label, value, onChange, disabled, rows = 4, hint }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; rows?: number; hint?: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} rows={rows} value={value.join('\n')} disabled={disabled} onChange={(e) => onChange(e.target.value.split('\n'))} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export type AiWriteTarget = { target: 'summary' } | { target: 'experience' | 'project'; index: number };
/** Returns the suggested text (already fact-checked by the API) or null when it failed. */
export type AiWrite = (t: AiWriteTarget) => Promise<{ summary?: string; bullets?: string[] } | null>;

function AiButton({ onClick, label, disabled }: { onClick: () => Promise<void>; label: string; disabled?: boolean }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Button type="button" variant="outline" size="sm" disabled={disabled || busy} aria-label={label}
      onClick={async () => { setBusy(true); try { await onClick(); } finally { setBusy(false); } }}>
      <Sparkles /> {busy ? 'Writing…' : 'Write with AI'}
    </Button>
  );
}

function move<T>(xs: T[], i: number, d: number) {
  const j = i + d;
  if (j < 0 || j >= xs.length) return xs;
  const out = [...xs];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

function ItemControls({ label, i, n, onMove, onRemove, disabled }: { label: string; i: number; n: number; onMove: (d: number) => void; onRemove: () => void; disabled?: boolean }) {
  if (disabled) return null;
  return (
    <div className="flex shrink-0 gap-0.5">
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => onMove(-1)}><ArrowUp /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={`Move ${label} down`} disabled={i === n - 1} onClick={() => onMove(1)}><ArrowDown /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-7 text-muted-foreground hover:text-destructive" aria-label={`Remove ${label}`} onClick={onRemove}><Trash2 /></Button>
    </div>
  );
}

function Section({ title, children, onAdd, addLabel, disabled }: { title: string; children: React.ReactNode; onAdd?: () => void; addLabel?: string; disabled?: boolean }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="flex-row items-center justify-between gap-2">
        <CardTitle>{title}</CardTitle>
        {onAdd && !disabled && <Button type="button" variant="outline" size="sm" onClick={onAdd}><Plus /> {addLabel}</Button>}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

export function CvEditor({ value: c, onChange, disabled, onAiWrite }: { value: CvContent; onChange: (c: CvContent) => void; disabled?: boolean; onAiWrite?: AiWrite }) {
  const ai = !disabled && onAiWrite;
  const set = <K extends keyof CvContent>(k: K, v: CvContent[K]) => onChange({ ...c, [k]: v });
  const basics = (k: keyof CvContent['basics'], v: string) => set('basics', { ...c.basics, [k]: v });
  const dis = { disabled };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <Section title="Contact">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="cv-name" label="Full name" value={c.basics.name} onChange={(e) => basics('name', e.target.value)} {...dis} />
          <Field id="cv-headline" label="Headline" placeholder="Senior Frontend Engineer" value={c.basics.headline} onChange={(e) => basics('headline', e.target.value)} {...dis} />
          <Field id="cv-email" label="Email" type="email" value={c.basics.email} onChange={(e) => basics('email', e.target.value)} {...dis} />
          <Field id="cv-phone" label="Phone" type="tel" value={c.basics.phone} onChange={(e) => basics('phone', e.target.value)} {...dis} />
          <Field id="cv-location" label="Location" value={c.basics.location} onChange={(e) => basics('location', e.target.value)} {...dis} />
          <Field id="cv-links" label="Links (comma separated)" placeholder="linkedin.com/in/…, github.com/…" value={c.basics.links.join(', ')}
            onChange={(e) => set('basics', { ...c.basics, links: e.target.value.split(',').map((x) => x.trimStart()) })} {...dis} />
        </div>
      </Section>

      <Section title="Summary">
        <div className="space-y-1.5">
          <Label htmlFor="cv-summary" className="sr-only">Summary</Label>
          <Textarea id="cv-summary" rows={4} value={c.summary} onChange={(e) => set('summary', e.target.value)} placeholder="Two or three lines on what you do and the results you’re known for." {...dis} />
          {ai && (
            <div className="flex flex-wrap items-center gap-2">
              <AiButton label="Write summary with AI" onClick={async () => { const r = await ai({ target: 'summary' }); if (r?.summary) set('summary', r.summary); }} />
              <span className="text-xs text-muted-foreground">Uses only what is already in your CV.</span>
            </div>
          )}
        </div>
      </Section>

      <Section title="Skills">
        <Field id="cv-skills" label="Skills (comma separated)" placeholder="TypeScript, React, PostgreSQL" value={c.skills.join(', ')}
          onChange={(e) => set('skills', e.target.value.split(',').map((x) => x.trimStart()))} {...dis} />
      </Section>

      <Section title="Experience" addLabel="Add job" disabled={disabled}
        onAdd={() => set('experience', [...c.experience, { company: '', title: '', start: '', end: '', location: '', bullets: [] }])}>
        {!c.experience.length && <p className="text-sm text-muted-foreground">No jobs yet.</p>}
        {c.experience.map((e, i) => {
          const upd = (patch: Partial<typeof e>) => set('experience', c.experience.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          const label = e.title || e.company || `job ${i + 1}`;
          return (
            <div role="group" key={i} className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-medium">{e.title || e.company ? `${e.title}${e.company ? ` · ${e.company}` : ''}` : `Job ${i + 1}`}</p>
                <ItemControls label={label} i={i} n={c.experience.length} disabled={disabled} onMove={(d) => set('experience', move(c.experience, i, d))} onRemove={() => set('experience', c.experience.filter((_, j) => j !== i))} />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id={`exp-${i}-title`} label="Title" value={e.title} onChange={(ev) => upd({ title: ev.target.value })} {...dis} />
                <Field id={`exp-${i}-company`} label="Company" value={e.company} onChange={(ev) => upd({ company: ev.target.value })} {...dis} />
                <Field id={`exp-${i}-start`} label="Start" placeholder="Jan 2023" value={e.start} onChange={(ev) => upd({ start: ev.target.value })} {...dis} />
                <Field id={`exp-${i}-end`} label="End" placeholder="Present" value={e.end} onChange={(ev) => upd({ end: ev.target.value })} {...dis} />
                <Field id={`exp-${i}-location`} label="Location" className="sm:col-span-2" value={e.location} onChange={(ev) => upd({ location: ev.target.value })} {...dis} />
              </div>
              <LinesField id={`exp-${i}-bullets`} label="Achievements (one per line)" value={e.bullets} onChange={(b) => upd({ bullets: b })} disabled={disabled}
                hint="Start with a verb and include a number: “Cut load time by 38%…”" />
              {ai && e.bullets.some((b) => b.trim()) && (
                <AiButton label={`Improve bullets for ${label} with AI`} onClick={async () => { const r = await ai({ target: 'experience', index: i }); if (r?.bullets) upd({ bullets: r.bullets }); }} />
              )}
            </div>
          );
        })}
      </Section>

      <Section title="Projects" addLabel="Add project" disabled={disabled} onAdd={() => set('projects', [...c.projects, { name: '', link: '', bullets: [] }])}>
        {!c.projects.length && <p className="text-sm text-muted-foreground">No projects yet.</p>}
        {c.projects.map((p, i) => {
          const upd = (patch: Partial<typeof p>) => set('projects', c.projects.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div role="group" key={i} className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-medium">{p.name || `Project ${i + 1}`}</p>
                <ItemControls label={p.name || `project ${i + 1}`} i={i} n={c.projects.length} disabled={disabled} onMove={(d) => set('projects', move(c.projects, i, d))} onRemove={() => set('projects', c.projects.filter((_, j) => j !== i))} />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id={`proj-${i}-name`} label="Name" value={p.name} onChange={(ev) => upd({ name: ev.target.value })} {...dis} />
                <Field id={`proj-${i}-link`} label="Link" value={p.link} onChange={(ev) => upd({ link: ev.target.value })} {...dis} />
              </div>
              <LinesField id={`proj-${i}-bullets`} label="Highlights (one per line)" rows={3} value={p.bullets} onChange={(b) => upd({ bullets: b })} disabled={disabled} />
              {ai && p.bullets.some((b) => b.trim()) && (
                <AiButton label={`Improve highlights for ${p.name || `project ${i + 1}`} with AI`} onClick={async () => { const r = await ai({ target: 'project', index: i }); if (r?.bullets) upd({ bullets: r.bullets }); }} />
              )}
            </div>
          );
        })}
      </Section>

      <Section title="Education" addLabel="Add school" disabled={disabled} onAdd={() => set('education', [...c.education, { school: '', degree: '', start: '', end: '' }])}>
        {!c.education.length && <p className="text-sm text-muted-foreground">No education yet.</p>}
        {c.education.map((e, i) => {
          const upd = (patch: Partial<typeof e>) => set('education', c.education.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div role="group" key={i} className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-medium">{e.school || `School ${i + 1}`}</p>
                <ItemControls label={e.school || `school ${i + 1}`} i={i} n={c.education.length} disabled={disabled} onMove={(d) => set('education', move(c.education, i, d))} onRemove={() => set('education', c.education.filter((_, j) => j !== i))} />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id={`edu-${i}-degree`} label="Degree" value={e.degree} onChange={(ev) => upd({ degree: ev.target.value })} {...dis} />
                <Field id={`edu-${i}-school`} label="School" value={e.school} onChange={(ev) => upd({ school: ev.target.value })} {...dis} />
                <Field id={`edu-${i}-start`} label="Start" value={e.start} onChange={(ev) => upd({ start: ev.target.value })} {...dis} />
                <Field id={`edu-${i}-end`} label="End" value={e.end} onChange={(ev) => upd({ end: ev.target.value })} {...dis} />
              </div>
            </div>
          );
        })}
      </Section>

      <Section title="Certifications">
        <LinesField id="cv-certs" label="Certifications (one per line)" rows={3} value={c.certifications} onChange={(v) => set('certifications', v)} disabled={disabled} />
      </Section>
    </div>
  );
}

/** Trims and drops empty lines/items before saving, mirroring the API's lenient schema. */
export function clean(c: CvContent): CvContent {
  const t = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
  return {
    basics: { ...c.basics, links: t(c.basics.links) },
    summary: c.summary.trim(),
    skills: t(c.skills),
    experience: c.experience.map((e) => ({ ...e, bullets: t(e.bullets) })).filter((e) => e.company.trim() || e.title.trim() || e.bullets.length),
    education: c.education.filter((e) => e.school.trim() || e.degree.trim()),
    projects: c.projects.map((p) => ({ ...p, bullets: t(p.bullets) })).filter((p) => p.name.trim() || p.bullets.length),
    certifications: t(c.certifications),
  };
}
