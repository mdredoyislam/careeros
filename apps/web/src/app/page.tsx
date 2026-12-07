import { PLAN_LIMITS } from '@careeros/shared';
import {
  ArrowRight, AtSign, BadgeCheck, Bot, BriefcaseBusiness, Check, FileText, Globe2, Mail, Radar, ShieldCheck, Smartphone, Sparkles, Wand2,
} from 'lucide-react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = {
  title: 'CareerOS: job search on autopilot, for Bangladesh and beyond',
  description: 'CareerOS finds jobs on bdjobs, LinkedIn, Facebook and X, tailors your CV to each one and drafts the application. Nothing is sent until you approve it.',
};

// Pricing comes from the API so the bKash number and price stay in one place (.env); these are the fallbacks.
interface Pricing { bkash: { number: string | null; priceBdt: number; type: string } }
const FALLBACK: Pricing = { bkash: { number: null, priceBdt: 499, type: 'Personal (Send Money)' } };

async function pricing(): Promise<Pricing> {
  const api = process.env.API_INTERNAL_URL || 'http://localhost:4000';
  try {
    const r = await fetch(`${api}/api/public/pricing`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) });
    return r.ok ? ((await r.json()) as Pricing) : FALLBACK;
  } catch {
    return FALLBACK;
  }
}

const SOURCES = [
  { name: 'bdjobs', note: 'Public job search' },
  { name: 'LinkedIn', note: 'Public job posts' },
  { name: 'Facebook', note: 'Hiring posts and groups' },
  { name: 'X (Twitter)', note: 'Hiring posts' },
  { name: 'Email alerts', note: 'From your inbox' },
  { name: 'Remote boards', note: 'Remotive, Jobicy and more' },
];

const STEPS = [
  { icon: FileText, title: 'Add your CV', body: 'Import a PDF or build one. It is the only source of facts the AI writes from.' },
  { icon: Radar, title: 'Autopilot searches daily', body: 'Your keywords on bdjobs, LinkedIn, Facebook, X and remote boards. Every job gets a match score.' },
  { icon: Wand2, title: 'Weak match? CV tailored', body: 'For a near match, a CV version is saved for that job: reordered and reworded, never invented.' },
  { icon: ShieldCheck, title: 'You approve', body: 'Each application, with its cover letter, waits for your approval. Reject or edit anything.' },
  { icon: Mail, title: 'Applied for you', body: 'Ads that ask for CVs by email get them from your own mailbox. Supported job forms are filled in.' },
];

const FEATURES = [
  { icon: Bot, title: 'An agent, not a spam bot', body: 'Paced to a few applications a day, only to jobs that match, and only after you say yes.' },
  { icon: Sparkles, title: 'Free AI included', body: 'A local Qwen model on every plan. Bring ChatGPT, Claude, Gemini or DeepSeek keys if you prefer.' },
  { icon: AtSign, title: 'Your email, your sender', body: 'Connect Gmail or Outlook with an app password. Applications come from you, and you see them in Sent.' },
  { icon: Globe2, title: 'Posts that sound like you', body: 'Drafted LinkedIn, Facebook and X posts, published only when you approve.' },
];

const fmtLimit = (v: number | null) => (v === null ? 'Unlimited' : v.toLocaleString('en-US'));

export default async function Landing() {
  const [{ bkash }, jar] = await Promise.all([pricing(), cookies()]);
  const signedIn = jar.has('cos_at');
  const pro = PLAN_LIMITS.PRO, free = PLAN_LIMITS.FREE;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <nav className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6" aria-label="Main">
          <Link href="/" aria-label="CareerOS home"><Logo /></Link>
          <div className="ml-auto hidden items-center gap-5 text-sm text-muted-foreground md:flex">
            <a href="#how" className="hover:text-foreground">How it works</a>
            <a href="#sources" className="hover:text-foreground">Sources</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
          </div>
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            {signedIn ? (
              <Button asChild size="sm"><Link href="/dashboard">Open dashboard <ArrowRight /></Link></Button>
            ) : (
              <>
                <Button asChild size="sm" variant="ghost"><Link href="/login">Sign in</Link></Button>
                <Button asChild size="sm"><Link href="/register">Start free</Link></Button>
              </>
            )}
          </div>
        </nav>
      </header>

      <main>
        <section className="relative overflow-hidden border-b">
          <div aria-hidden className="pointer-events-none absolute -top-48 left-1/2 size-[640px] -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" />
          <div className="relative mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div className="space-y-6">
              <p className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">
                <BadgeCheck className="size-3.5 text-success" aria-hidden /> Nothing is sent until you approve it
              </p>
              <h1 className="text-4xl leading-[1.1] font-semibold tracking-tight text-balance sm:text-5xl">
                Your job search on autopilot, from bdjobs to LinkedIn.
              </h1>
              <p className="max-w-xl text-lg text-muted-foreground text-pretty">
                CareerOS finds matching jobs every day, tailors your CV when a job is a near miss, writes the cover letter and lines up the
                application for one click from you.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button asChild size="lg"><Link href={signedIn ? '/dashboard' : '/register'}>{signedIn ? 'Open dashboard' : 'Start free'} <ArrowRight /></Link></Button>
                <Button asChild size="lg" variant="outline"><a href="#how">See how it works</a></Button>
              </div>
              <p className="text-sm text-muted-foreground">Free plan, no card. Pro is ৳{bkash.priceBdt.toLocaleString('en-US')} a month with bKash.</p>
            </div>

            {/* A static picture of the review queue: what a morning with autopilot looks like. */}
            <div className="rounded-2xl border bg-card p-4 shadow-xl shadow-primary/5" aria-label="Example: applications waiting for approval">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm font-medium">Ready for you this morning</p>
                <span className="rounded-full bg-[color-mix(in_oklch,var(--warning)_18%,transparent)] px-2 py-0.5 text-xs font-medium">3 to approve</span>
              </div>
              <ul className="space-y-2">
                {[
                  { t: 'Frontend Developer (React)', c: 'Dhaka · via bdjobs', s: 86, tag: 'Apply by email' },
                  { t: 'Software Engineer', c: 'Remote · via LinkedIn', s: 78, tag: 'CV tailored' },
                  { t: 'Junior Web Developer', c: 'Chattogram · via Facebook', s: 64, tag: 'CV tailored' },
                ].map((j) => (
                  <li key={j.t} className="flex items-center gap-3 rounded-lg border p-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular">{j.s}%</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{j.t}</span>
                      <span className="block truncate text-xs text-muted-foreground">{j.c}</span>
                    </span>
                    <span className="hidden shrink-0 rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground sm:inline">{j.tag}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex gap-2">
                <span className="flex h-8 flex-1 items-center justify-center rounded-md bg-primary text-[13px] font-medium text-primary-foreground">Approve and apply</span>
                <span className="flex h-8 items-center justify-center rounded-md border px-3 text-[13px]">Review</span>
              </div>
            </div>
          </div>
        </section>

        <section id="sources" className="border-b bg-muted/30">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
            <h2 className="text-center text-sm font-medium tracking-wide text-muted-foreground uppercase">Where autopilot looks</h2>
            <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {SOURCES.map((s) => (
                <li key={s.name} className="rounded-xl border bg-card p-4 text-center">
                  <p className="font-semibold">{s.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{s.note}</p>
                </li>
              ))}
            </ul>
            <p className="mx-auto mt-5 max-w-2xl text-center text-sm text-muted-foreground">
              No passwords for job sites. CareerOS reads public job listings and posts, so your LinkedIn or Facebook account is never at risk.
            </p>
          </div>
        </section>

        <section id="how" className="border-b">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <div className="max-w-2xl space-y-2">
              <h2 className="text-3xl font-semibold tracking-tight">How autopilot works</h2>
              <p className="text-muted-foreground">Five steps, and only one of them is yours: the approval.</p>
            </div>
            <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {STEPS.map(({ icon: Icon, title, body }, i) => (
                <li key={title} className="relative rounded-xl border bg-card p-5">
                  <span className="absolute top-4 right-4 text-xs font-semibold text-muted-foreground tabular">{i + 1}</span>
                  <Icon className="size-5 text-primary" aria-hidden />
                  <p className="mt-3 font-medium">{title}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-b bg-muted/30">
          <div className="mx-auto grid max-w-6xl gap-4 px-4 py-16 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <div key={title} className="rounded-xl border bg-card p-5">
                <Icon className="size-5 text-primary" aria-hidden />
                <p className="mt-3 font-medium">{title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{body}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="pricing" className="border-b">
          <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
            <div className="text-center">
              <h2 className="text-3xl font-semibold tracking-tight">Simple pricing</h2>
              <p className="mt-2 text-muted-foreground">Start free. Upgrade with bKash when autopilot earns it.</p>
            </div>
            <div className="mt-10 grid gap-5 md:grid-cols-2">
              <PlanCard
                name="Free" price="৳0" cta={signedIn ? 'Open dashboard' : 'Start free'} href={signedIn ? '/dashboard' : '/register'}
                items={[
                  `${fmtLimit(free.applicationsPerMonth)} applications a month`, `${fmtLimit(free.savedSearches)} autopilot search`,
                  `${fmtLimit(free.agentRunsPerMonth)} agent runs a month`, `${fmtLimit(free.cvs)} CVs`, 'Free local AI (Qwen)',
                ]}
              />
              <PlanCard
                featured name="Pro" price={`৳${bkash.priceBdt.toLocaleString('en-US')}`} cta="Upgrade to Pro" href={signedIn ? '/dashboard' : '/register'}
                items={[
                  'Unlimited applications and CVs', `${fmtLimit(pro.savedSearches)} autopilot searches`, `${fmtLimit(pro.agentRunsPerMonth)} agent runs a month`,
                  `Up to ${pro.autoSubmitsPerDay} approved applications sent a day`, 'AI CV tailoring for every job',
                ]}
              />
            </div>

            {bkash.number && (
              <div className="mx-auto mt-8 max-w-2xl rounded-xl border bg-card p-5" aria-labelledby="bkash-title">
                <div className="flex flex-wrap items-center gap-2">
                  <Smartphone className="size-5 text-primary" aria-hidden />
                  <h3 id="bkash-title" className="font-semibold">Pay with bKash</h3>
                </div>
                <ol className="mt-3 space-y-1.5 text-sm text-muted-foreground">
                  <li>1. Sign up and open <span className="text-foreground">Plan &amp; billing</span> in your workspace.</li>
                  <li>
                    2. <span className="text-foreground">Send Money</span> ৳{bkash.priceBdt.toLocaleString('en-US')} to{' '}
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground tabular">{bkash.number}</span> ({bkash.type}).
                  </li>
                  <li>3. Enter your bKash number and the Transaction ID. Pro turns on once the payment is verified.</li>
                </ol>
              </div>
            )}
          </div>
        </section>

        <section>
          <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
            <BriefcaseBusiness className="mx-auto size-6 text-primary" aria-hidden />
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-balance">Wake up to applications that are ready to send.</h2>
            <div className="mt-6 flex justify-center">
              <Button asChild size="lg"><Link href={signedIn ? '/dashboard' : '/register'}>{signedIn ? 'Open dashboard' : 'Create your free account'} <ArrowRight /></Link></Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <Logo compact />
          <span>© {new Date().getFullYear()} CareerOS</span>
          <span className="ml-auto flex gap-4">
            <Link href="/login" className="hover:text-foreground">Sign in</Link>
            <Link href="/register" className="hover:text-foreground">Register</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}

function PlanCard({ name, price, items, cta, href, featured }: { name: string; price: string; items: string[]; cta: string; href: string; featured?: boolean }) {
  return (
    <div className={`flex flex-col rounded-2xl border bg-card p-6 ${featured ? 'border-primary shadow-lg shadow-primary/10' : ''}`}>
      <div className="flex items-center gap-2">
        <p className="font-semibold">{name}</p>
        {featured && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Most useful</span>}
      </div>
      <p className="mt-3"><span className="text-4xl font-semibold tracking-tight tabular">{price}</span><span className="text-muted-foreground"> / month</span></p>
      <ul className="mt-5 flex-1 space-y-2 text-sm">
        {items.map((i) => <li key={i} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> {i}</li>)}
      </ul>
      <Button asChild className="mt-6" variant={featured ? 'default' : 'outline'}><Link href={href}>{cta}</Link></Button>
    </div>
  );
}
