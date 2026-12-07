'use client';

import type { WorkspaceSummary } from '@careeros/shared';
import {
  Bot, BriefcaseBusiness, Check, CreditCard, ChevronsUpDown, FileText, LayoutDashboard, LogOut, MailWarning, Menu, Monitor, Moon, PenSquare, Plus,
  Radar, ScrollText, Settings, Shield, Sparkles, Store, Sun, Users, UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import * as React from 'react';
import { toast } from 'sonner';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import {
  Avatar, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger, Sheet,
} from '@/components/ui/overlays';
import { Badge, Input, Label, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

interface NavItem { href: string; label: string; icon: React.ElementType; soon?: boolean }

function workspaceNav(id: string): { title: string; items: NavItem[] }[] {
  const b = `/w/${id}`;
  return [
    { title: 'Workspace', items: [
      { href: b, label: 'Overview', icon: LayoutDashboard },
      { href: `${b}/members`, label: 'Members', icon: Users },
      { href: `${b}/activity`, label: 'Activity', icon: ScrollText },
      { href: `${b}/settings`, label: 'Settings', icon: Settings },
      { href: `${b}/ai`, label: 'AI models', icon: Sparkles },
    ] },
    { title: 'Career agent', items: [
      { href: `${b}/cv`, label: 'CV builder', icon: FileText },
      { href: `${b}/agent`, label: 'Agent', icon: Bot },
      { href: `${b}/discover`, label: 'Discover jobs', icon: Radar },
      { href: `${b}/jobs`, label: 'Applications', icon: BriefcaseBusiness },
      { href: `${b}/marketplace`, label: 'Marketplace', icon: Store },
      { href: `${b}/content`, label: 'Content', icon: PenSquare },
      { href: `${b}/connections`, label: 'Profiles', icon: UserRound },
    ] },
    { title: 'Account', items: [
      { href: `${b}/billing`, label: 'Plan & billing', icon: CreditCard },
    ] },
  ];
}

const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'Platform overview', icon: LayoutDashboard },
  { href: '/admin/users', label: 'Users', icon: Users },
  { href: '/admin/workspaces', label: 'Workspaces', icon: BriefcaseBusiness },
  { href: '/admin/billing', label: 'Upgrade requests', icon: CreditCard },
  { href: '/admin/audit', label: 'Audit log', icon: ScrollText },
];

export function useActiveWorkspaceId(): string | undefined {
  const path = usePathname();
  const { me } = useSession();
  const fromPath = path.match(/^\/w\/([^/]+)/)?.[1];
  const [stored, setStored] = React.useState<string | null>(null);
  React.useEffect(() => {
    try { setStored(localStorage.getItem('cos.ws')); } catch { /* storage blocked */ }
  }, []);
  React.useEffect(() => {
    if (fromPath) try { localStorage.setItem('cos.ws', fromPath); } catch { /* storage blocked */ }
  }, [fromPath]);
  const ids = me?.workspaces.map((w) => w.id) ?? [];
  return [fromPath, stored].find((id) => id && ids.includes(id)) ?? ids[0];
}

function NavLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const path = usePathname();
  const active = !item.soon && (path === item.href || (item.href.split('/').length > 3 && path.startsWith(item.href)));
  const Icon = item.icon;
  if (item.soon) {
    return (
      <span className="flex h-8 cursor-not-allowed items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground/70" title="Arrives in Phase 2">
        <Icon className="size-4" /> {item.label}
        <Badge tone="outline" className="ml-auto px-1.5 py-0 text-[10px]">Soon</Badge>
      </span>
    );
  }
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors',
        active ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <Icon className={cn('size-4', active && 'text-primary')} /> {item.label}
    </Link>
  );
}

function CreateWorkspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { refresh } = useSession();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') || '');
    setBusy(true);
    try {
      const ws = await api<{ id: string }>('/workspaces', { method: 'POST', body: { name } });
      await refresh();
      onOpenChange(false);
      toast.success(`Workspace “${name}” created`);
      router.push(`/w/${ws.id}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not create workspace');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create a workspace" description="Workspaces keep profiles, CVs and applications separate — e.g. one per job search or per client.">
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ws-name">Name</Label>
            <Input id="ws-name" name="name" required minLength={2} maxLength={60} autoFocus placeholder="Freelance clients" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>Create workspace</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function WorkspaceSwitcher({ current, workspaces }: { current?: WorkspaceSummary; workspaces: WorkspaceSummary[] }) {
  const router = useRouter();
  const [creating, setCreating] = React.useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-2.5 rounded-lg border bg-card p-2 text-left shadow-xs transition hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-sm font-semibold text-primary">
            {current?.name[0]?.toUpperCase() ?? '·'}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{current?.name ?? 'Select workspace'}</span>
            <span className="block text-xs text-muted-foreground">{current ? `${current.plan === 'PRO' ? 'Pro' : 'Free'} · ${current.role.toLowerCase()}` : ''}</span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[var(--radix-dropdown-menu-trigger-width)]">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {workspaces.map((w) => (
            <DropdownMenuItem key={w.id} onSelect={() => router.push(`/w/${w.id}`)}>
              <span className="flex size-5 items-center justify-center rounded bg-muted text-[10px] font-semibold">{w.name[0]?.toUpperCase()}</span>
              <span className="truncate">{w.name}</span>
              {w.id === current?.id && <Check className="ml-auto text-primary" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <Plus /> New workspace
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  const { me } = useSession();
  const path = usePathname();
  const wsId = useActiveWorkspaceId();
  const current = me?.workspaces.find((w) => w.id === wsId);
  const inAdmin = path.startsWith('/admin');

  return (
    <div className="flex h-full flex-col gap-5 p-3">
      <div className="flex h-9 items-center px-1.5">
        <Link href="/dashboard" onClick={onNavigate}><Logo /></Link>
      </div>
      {me ? <WorkspaceSwitcher current={current} workspaces={me.workspaces} /> : <Skeleton className="h-[50px]" />}
      <nav className="flex-1 space-y-5 overflow-y-auto" aria-label="Main">
        {inAdmin ? (
          <div className="space-y-0.5">
            <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Super admin</p>
            {ADMIN_NAV.map((i) => <NavLink key={i.href} item={i} onNavigate={onNavigate} />)}
          </div>
        ) : (
          wsId && workspaceNav(wsId).map((g) => (
            <div key={g.title} className="space-y-0.5">
              <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{g.title}</p>
              {g.items.map((i) => <NavLink key={i.label} item={i} onNavigate={onNavigate} />)}
            </div>
          ))
        )}
      </nav>
      {me?.user.isSuperAdmin && (
        <Link
          href={inAdmin ? (wsId ? `/w/${wsId}` : '/dashboard') : '/admin'}
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2 text-sm text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
        >
          <Shield className="size-4 text-primary" /> {inAdmin ? 'Back to workspace' : 'Super admin console'}
        </Link>
      )}
    </div>
  );
}

function ThemeMenuItems() {
  const { theme, setTheme } = useTheme();
  const opts = [['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Monitor]] as const;
  return (
    <>
      <DropdownMenuLabel>Theme</DropdownMenuLabel>
      {opts.map(([v, label, Icon]) => (
        <DropdownMenuItem key={v} onSelect={(e) => { e.preventDefault(); setTheme(v); }}>
          <Icon /> {label} {theme === v && <Check className="ml-auto text-primary" />}
        </DropdownMenuItem>
      ))}
    </>
  );
}

function UserMenu() {
  const { me, logout } = useSession();
  if (!me) return <Skeleton className="size-8 rounded-full" />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none" aria-label="Account menu">
        <Avatar name={me.user.name} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <div className="px-2 py-1.5">
          <p className="truncate text-sm font-medium">{me.user.name}</p>
          <p className="truncate text-xs text-muted-foreground">{me.user.email}</p>
        </div>
        <DropdownMenuSeparator />
        <ThemeMenuItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => logout()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function VerifyBanner() {
  const { me } = useSession();
  const [sent, setSent] = React.useState(false);
  if (!me || me.user.emailVerified) return null;
  async function resend() {
    try {
      await api('/auth/verify-email/resend', { method: 'POST' });
      setSent(true);
      toast.success(`Verification link sent to ${me!.user.email}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not send the email');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-warning/10 px-4 py-2 text-sm sm:px-6">
      <MailWarning className="size-4 shrink-0 text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning" />
      <span className="min-w-0 flex-1">Verify <span className="font-medium">{me.user.email}</span> to receive job matches and approval requests.</span>
      <Button size="sm" variant="outline" onClick={resend} disabled={sent}>{sent ? 'Link sent' : 'Resend link'}</Button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[260px_1fr]">
      <aside className="sticky top-0 hidden h-dvh border-r bg-sidebar lg:block">
        <SidebarBody />
      </aside>
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SidebarBody onNavigate={() => setMobileOpen(false)} />
      </Sheet>
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur-md sm:px-6">
          <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu />
          </Button>
          <Logo compact className="lg:hidden" />
          <div className="ml-auto flex items-center gap-2">
            <UserMenu />
          </div>
        </header>
        <VerifyBanner />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8">{children}</main>
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
