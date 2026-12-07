import type { LucideIcon } from 'lucide-react';
import { Card, CardContent, Skeleton } from '@/components/ui/primitives';

export function StatCard({ label, value, hint, icon: Icon, loading }: { label: string; value?: number | string; hint?: React.ReactNode; icon: LucideIcon; loading?: boolean }) {
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <Icon className="size-4 text-muted-foreground" aria-hidden />
        </div>
        {loading || value === undefined ? (
          <Skeleton className="h-8 w-16" />
        ) : (
          <p className="text-3xl font-semibold tracking-tight tabular">{typeof value === 'number' ? value.toLocaleString() : value}</p>
        )}
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}
