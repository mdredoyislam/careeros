import { cn } from '@/lib/utils';
import { dateRange, type CvContent, type CvTemplate } from './types';

// ATS-safe output: one column, real text, standard headings, no tables/images/icons.
// Colours come from props-free classes so the print route can render on white regardless of theme.
const T: Record<CvTemplate, { root: string; name: string; h2: string; section: string; meta: string }> = {
  classic: {
    root: 'font-serif text-[13px] leading-relaxed', name: 'text-center text-[26px] font-semibold tracking-tight',
    h2: 'border-b border-neutral-400 pb-0.5 text-[13px] font-bold uppercase tracking-[0.12em]', section: 'mt-5', meta: 'text-center',
  },
  modern: {
    root: 'font-sans text-[13px] leading-relaxed', name: 'text-[28px] font-semibold tracking-tight',
    h2: 'border-l-[3px] border-[#257de0] pl-2 text-[13px] font-semibold uppercase tracking-wider text-[#1d5fae]', section: 'mt-5', meta: '',
  },
  compact: {
    root: 'font-sans text-[12px] leading-snug', name: 'text-[20px] font-bold',
    h2: 'border-b border-neutral-300 text-[12px] font-bold uppercase tracking-wide', section: 'mt-3', meta: '',
  },
};

function Section({ title, t, children }: { title: string; t: (typeof T)[CvTemplate]; children: React.ReactNode }) {
  return (
    <section className={t.section}>
      <h2 className={t.h2}>{title}</h2>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Bullets({ items }: { items: string[] }) {
  const xs = items.filter((b) => b.trim());
  return xs.length ? <ul className="mt-1 list-disc space-y-0.5 pl-5">{xs.map((b, i) => <li key={i}>{b}</li>)}</ul> : null;
}

export function CvDocument({ content: c, template = 'classic', className }: { content: CvContent; template?: CvTemplate; className?: string }) {
  const t = T[template] ?? T.classic;
  const contact = [c.basics.email, c.basics.phone, c.basics.location, ...c.basics.links].filter((x) => x?.trim());
  return (
    <article data-template={template} className={cn('cv-doc break-words bg-white text-neutral-900', t.root, className)}>
      <header className={t.meta}>
        {c.basics.name && <h1 className={t.name}>{c.basics.name}</h1>}
        {c.basics.headline && <p className="mt-0.5 text-[14px] text-neutral-700">{c.basics.headline}</p>}
        {contact.length > 0 && <p className="mt-1 text-neutral-700">{contact.join(' | ')}</p>}
      </header>

      {c.summary.trim() && <Section t={t} title="Summary"><p>{c.summary}</p></Section>}
      {c.skills.length > 0 && <Section t={t} title="Skills"><p>{c.skills.join(', ')}</p></Section>}
      {c.experience.length > 0 && (
        <Section t={t} title="Experience">
          <div className={template === 'compact' ? 'space-y-2' : 'space-y-3'}>
            {c.experience.map((e, i) => (
              <div key={i} className="break-inside-avoid">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p><strong>{e.title}</strong>{e.company && <>, {e.company}</>}{e.location && <span className="text-neutral-600">, {e.location}</span>}</p>
                  <p className="text-neutral-600">{dateRange(e.start, e.end)}</p>
                </div>
                <Bullets items={e.bullets} />
              </div>
            ))}
          </div>
        </Section>
      )}
      {c.projects.length > 0 && (
        <Section t={t} title="Projects">
          <div className="space-y-2">
            {c.projects.map((p, i) => (
              <div key={i} className="break-inside-avoid">
                <p><strong>{p.name}</strong>{p.link && <span className="text-neutral-600"> | {p.link}</span>}</p>
                <Bullets items={p.bullets} />
              </div>
            ))}
          </div>
        </Section>
      )}
      {c.education.length > 0 && (
        <Section t={t} title="Education">
          <div className="space-y-1">
            {c.education.map((e, i) => (
              <div key={i} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p><strong>{e.degree}</strong>{e.school && <>, {e.school}</>}</p>
                <p className="text-neutral-600">{dateRange(e.start, e.end)}</p>
              </div>
            ))}
          </div>
        </Section>
      )}
      {c.certifications.length > 0 && (
        <Section t={t} title="Certifications"><ul className="list-disc space-y-0.5 pl-5">{c.certifications.map((x, i) => <li key={i}>{x}</li>)}</ul></Section>
      )}
    </article>
  );
}
