import Link from 'next/link';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <Logo />
      <p className="text-5xl font-semibold tracking-tight tabular">404</p>
      <p className="text-muted-foreground">This page doesn’t exist or you don’t have access to it.</p>
      <Button asChild><Link href="/dashboard">Go to dashboard</Link></Button>
    </div>
  );
}
