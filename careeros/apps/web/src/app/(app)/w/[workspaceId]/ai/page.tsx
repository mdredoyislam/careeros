'use client';

import { can } from '@careeros/shared';
import { useParams } from 'next/navigation';
import * as React from 'react';
import useSWR from 'swr';
import { LearningCard } from '@/components/ai/learning';
import { AddProviderDialog, ProviderList, type AiProvidersResponse, type CatalogEntry } from '@/components/ai/providers';
import { PageHeader } from '@/components/app-shell';
import { Card, CardContent, Skeleton } from '@/components/ui/primitives';
import { useWorkspace } from '@/lib/session';

export default function AiModelsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const base = `/workspaces/${workspaceId}/ai-providers`;
  const list = useSWR<AiProvidersResponse>(base);
  const catalog = useSWR<CatalogEntry[]>(`${base}/catalog`);
  const [adding, setAdding] = React.useState(false);
  const canManage = !!ws && can(ws.role, 'connections.manage');

  return (
    <>
      <PageHeader title="AI models" description="Connect ChatGPT, Claude, Gemini, DeepSeek or a free local Qwen. They power CV writing, tailoring, cover letters, posts and proposals." />
      <div className="max-w-3xl space-y-6">
        {!list.data || !catalog.data ? <Skeleton className="h-64" /> : (
          <ProviderList data={list.data} base={base} canManage={canManage} onChange={() => list.mutate()} onAdd={() => setAdding(true)} />
        )}
        <LearningCard workspaceId={workspaceId} canManage={canManage} />
        <Card>
          <CardContent className="space-y-2 pt-6 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">Which is free?</p>
            <ul className="list-disc space-y-1 pl-5">
              <li><span className="text-foreground">Qwen via Ollama</span>: fully free and private; it runs on the server machine.</li>
              <li><span className="text-foreground">Gemini</span>: Google AI Studio keys have a free tier with daily limits.</li>
              <li><span className="text-foreground">ChatGPT, Claude, DeepSeek</span>: their APIs bill per use from your own account (a ChatGPT or Claude app subscription does not include API usage).</li>
            </ul>
            <p>Add several: when one hits its limit, the next one takes over.</p>
          </CardContent>
        </Card>
      </div>
      {catalog.data && <AddProviderDialog open={adding} onOpenChange={setAdding} base={base} catalog={catalog.data} onAdded={() => list.mutate()} />}
    </>
  );
}
