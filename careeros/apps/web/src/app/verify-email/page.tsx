import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Logo } from '@/components/logo';
import { VerifyEmail } from '@/components/token-forms';

export const metadata: Metadata = { title: 'Verify email' };

// Outside the (auth) group: the link may be opened while signed in or out.
export default function VerifyEmailPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-8">
        <Logo className="justify-center" />
        <Suspense><VerifyEmail /></Suspense>
      </div>
    </main>
  );
}
