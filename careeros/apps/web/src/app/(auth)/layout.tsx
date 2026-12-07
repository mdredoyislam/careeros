import { BriefcaseBusiness, CheckCircle2, FileText, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Logo } from '@/components/logo';

const POINTS = [
  { icon: FileText, title: 'ATS-ready CVs', body: 'Tailored to each job, scored before you send.' },
  { icon: BriefcaseBusiness, title: 'Applications on autopilot', body: 'Matched roles from bdjobs, LinkedIn, Facebook, X and remote boards, ready for your approval.' },
  { icon: Sparkles, title: 'Content that sounds like you', body: 'Drafted posts and profile updates, scheduled when you approve.' },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-[oklch(0.2_0.06_270)] p-10 text-white lg:flex lg:flex-col">
        <div aria-hidden className="pointer-events-none absolute -top-40 -left-24 size-[520px] rounded-full bg-[oklch(0.55_0.22_275)] opacity-40 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -right-32 bottom-[-180px] size-[460px] rounded-full bg-[oklch(0.62_0.17_220)] opacity-30 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,.05)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
        <Link href="/" className="relative w-fit"><Logo className="text-white" /></Link>
        <div className="relative mt-auto max-w-md space-y-8">
          <div className="space-y-3">
            <h1 className="text-3xl font-semibold leading-tight tracking-tight">Your career, run like a product.</h1>
            <p className="text-white/70">CareerOS finds the roles, tailors the CV and drafts the posts. Nothing goes out until you approve it.</p>
          </div>
          <ul className="space-y-4">
            {POINTS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                  <Icon className="size-4" />
                </span>
                <div>
                  <p className="font-medium">{title}</p>
                  <p className="text-sm text-white/60">{body}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-2 text-sm text-white/60">
            <CheckCircle2 className="size-4 text-emerald-300" /> Human approval on every action
          </p>
        </div>
      </aside>
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <Link href="/" className="mb-8 block w-fit lg:hidden"><Logo /></Link>
          {children}
        </div>
      </main>
    </div>
  );
}
