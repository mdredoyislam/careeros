'use client';

import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';

/** Only same-site relative paths are honoured, so ?next= can't redirect off-site. */
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/dashboard';
}

export function passwordIssues(pw: string): string[] {
  const out: string[] = [];
  if (pw.length < 10) out.push('10+ characters');
  if (!/[a-z]/.test(pw)) out.push('a lowercase letter');
  if (!/[A-Z]/.test(pw)) out.push('an uppercase letter');
  if (!/\d/.test(pw)) out.push('a number');
  return out;
}

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [pw, setPw] = React.useState('');
  const issues = mode === 'register' ? passwordIssues(pw) : [];

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = Object.fromEntries([...f.entries()].filter(([, v]) => v !== ''));
    if (mode === 'register' && issues.length) return setError(`Password needs ${issues.join(', ')}.`);
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, { method: 'POST', body });
      router.replace(next);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the server. Is the API running?');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {mode === 'register' && (
        <div className="space-y-2">
          <Label htmlFor="name">Full name</Label>
          <Input id="name" name="name" autoComplete="name" required minLength={2} placeholder="Ayesha Rahman" />
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="email">Work email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required placeholder="you@company.com" />
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="password">Password</Label>
          {mode === 'login' && <Link href="/forgot-password" className="text-xs font-medium text-primary hover:underline">Forgot password?</Link>}
        </div>
        <Input
          id="password" name="password" type="password" required
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          value={pw} onChange={(e) => setPw(e.target.value)}
          aria-describedby={mode === 'register' ? 'pw-help' : undefined}
        />
        {mode === 'register' && (
          <p id="pw-help" className="text-xs text-muted-foreground">
            {pw && !issues.length ? <span className="text-success">Strong enough.</span> : `Use ${(issues.length ? issues : passwordIssues('')).join(', ')}.`}
          </p>
        )}
      </div>
      {mode === 'register' && (
        <div className="space-y-2">
          <Label htmlFor="workspaceName">
            Workspace name <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input id="workspaceName" name="workspaceName" placeholder="My career" />
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" size="lg" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        {mode === 'login' ? 'Sign in' : 'Create account'}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        {mode === 'login' ? (
          <>New to CareerOS? <Link className="font-medium text-primary hover:underline" href={`/register${params.size ? `?${params}` : ''}`}>Create an account</Link></>
        ) : (
          <>Already have an account? <Link className="font-medium text-primary hover:underline" href={`/login${params.size ? `?${params}` : ''}`}>Sign in</Link></>
        )}
      </p>
    </form>
  );
}
