import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/token-forms';

export const metadata: Metadata = { title: 'Reset password' };

export default function ForgotPasswordPage() {
  return (
    <>
      <div className="mb-6 space-y-1.5">
        <h2 className="text-2xl font-semibold tracking-tight">Forgot your password?</h2>
        <p className="text-sm text-muted-foreground">Enter your email and we’ll send you a link to choose a new one.</p>
      </div>
      <ForgotPasswordForm />
    </>
  );
}
