'use client';

import { CheckCircle2, Loader2, MailCheck, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';
import { passwordIssues } from '@/components/auth-form';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server. Try again.');

function Alert({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{children}</p>;
}

export function ForgotPasswordForm() {
  const [state, setState] = React.useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = React.useState<string | null>(null);
  const [email, setEmail] = React.useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState('busy');
    setError(null);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setState('sent');
    } catch (err) {
      setError(errText(err));
      setState('idle');
    }
  }

  if (state === 'sent') {
    return (
      <div className="space-y-4">
        <div className="flex gap-3 rounded-lg border bg-muted/40 p-4">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" />
          <p className="text-sm">If an account exists for <span className="font-medium">{email}</span>, a reset link is on its way. It expires in 1 hour.</p>
        </div>
        <Button asChild variant="outline" className="w-full"><Link href="/login">Back to sign in</Link></Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
      </div>
      {error && <Alert>{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={state === 'busy'}>
        {state === 'busy' && <Loader2 className="animate-spin" />} Send reset link
      </Button>
      <p className="text-center text-sm text-muted-foreground">Remembered it? <Link className="font-medium text-primary hover:underline" href="/login">Sign in</Link></p>
    </form>
  );
}

export function ResetPasswordForm() {
  const token = useSearchParams().get('token') ?? '';
  const [pw, setPw] = React.useState('');
  const [state, setState] = React.useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = React.useState<string | null>(null);
  const issues = passwordIssues(pw);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (issues.length) return setError(`Password needs ${issues.join(', ')}.`);
    setState('busy');
    setError(null);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password: pw }, retry: false });
      setState('done');
    } catch (err) {
      setError(errText(err));
      setState('idle');
    }
  }

  if (!token) return <Alert>This reset link is incomplete. Request a new one from the sign-in page.</Alert>;
  if (state === 'done') {
    return (
      <div className="space-y-4">
        <div className="flex gap-3 rounded-lg border bg-muted/40 p-4">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
          <p className="text-sm">Password updated. You’ve been signed out on every device — sign in with your new password.</p>
        </div>
        <Button asChild className="w-full" size="lg"><Link href="/login">Sign in</Link></Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="password">New password</Label>
        <Input id="password" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} aria-describedby="pw-help" />
        <p id="pw-help" className="text-xs text-muted-foreground">
          {pw && !issues.length ? <span className="text-success">Strong enough.</span> : `Use ${(issues.length ? issues : passwordIssues('')).join(', ')}.`}
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={state === 'busy'}>
        {state === 'busy' && <Loader2 className="animate-spin" />} Set new password
      </Button>
    </form>
  );
}

export function VerifyEmail() {
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = React.useState<{ s: 'busy' | 'ok' | 'err'; msg?: string }>({ s: token ? 'busy' : 'err', msg: token ? undefined : 'This link is incomplete.' });
  const ran = React.useRef(false);

  React.useEffect(() => {
    if (!token || ran.current) return;
    ran.current = true; // the token is single-use, so never send it twice (React strict mode re-runs effects)
    api('/auth/verify-email', { method: 'POST', body: { token }, retry: false })
      .then(() => setState({ s: 'ok' }))
      .catch((e) => setState({ s: 'err', msg: errText(e) }));
  }, [token]);

  return (
    <div className="space-y-4 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        {state.s === 'busy' ? <Loader2 className="size-5 animate-spin" /> : state.s === 'ok' ? <CheckCircle2 className="size-5 text-success" /> : <TriangleAlert className="size-5" />}
      </span>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">{state.s === 'busy' ? 'Verifying…' : state.s === 'ok' ? 'Email verified' : 'Couldn’t verify'}</h1>
        <p className="text-sm text-muted-foreground">
          {state.s === 'ok' ? 'Thanks — your account is fully set up.' : state.s === 'err' ? `${state.msg} You can send a new link from your dashboard.` : 'One moment.'}
        </p>
      </div>
      <Button asChild className="w-full"><Link href="/dashboard">Go to dashboard</Link></Button>
    </div>
  );
}
