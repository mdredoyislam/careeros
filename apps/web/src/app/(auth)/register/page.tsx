import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthForm } from '@/components/auth-form';

export const metadata: Metadata = { title: 'Create account' };

export default function RegisterPage() {
  return (
    <>
      <div className="mb-6 space-y-1.5">
        <h2 className="text-2xl font-semibold tracking-tight">Create your account</h2>
        <p className="text-sm text-muted-foreground">Free plan. Your own private workspace is set up for you.</p>
      </div>
      <Suspense>
        <AuthForm mode="register" />
      </Suspense>
    </>
  );
}
