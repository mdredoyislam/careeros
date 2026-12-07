import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPasswordForm } from '@/components/token-forms';

export const metadata: Metadata = { title: 'Choose a new password' };

export default function ResetPasswordPage() {
  return (
    <>
      <div className="mb-6 space-y-1.5">
        <h2 className="text-2xl font-semibold tracking-tight">Choose a new password</h2>
        <p className="text-sm text-muted-foreground">This signs you out everywhere else.</p>
      </div>
      <Suspense><ResetPasswordForm /></Suspense>
    </>
  );
}
