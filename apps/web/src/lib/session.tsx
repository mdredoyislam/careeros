'use client';

import type { MeResponse, WorkspaceSummary } from '@careeros/shared';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import useSWR, { type KeyedMutator } from 'swr';
import { api, ApiError, fetcher } from './api';

interface Session {
  me: MeResponse | undefined;
  loading: boolean;
  refresh: KeyedMutator<MeResponse>;
  logout: () => Promise<void>;
}

const Ctx = React.createContext<Session | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data, isLoading, error, mutate } = useSWR<MeResponse>('/auth/me', fetcher, { shouldRetryOnError: false, revalidateOnFocus: true });

  React.useEffect(() => {
    if (error instanceof ApiError && error.status === 401) router.replace(`/login?next=${encodeURIComponent(location.pathname)}`);
  }, [error, router]);

  const logout = React.useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    await mutate(undefined, { revalidate: false });
    router.replace('/login');
  }, [mutate, router]);

  return <Ctx.Provider value={{ me: data, loading: isLoading, refresh: mutate, logout }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = React.useContext(Ctx);
  if (!s) throw new Error('useSession must be inside <SessionProvider>');
  return s;
}

export function useWorkspace(id: string): WorkspaceSummary | undefined {
  return useSession().me?.workspaces.find((w) => w.id === id);
}
