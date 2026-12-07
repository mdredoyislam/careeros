'use client';

import { ArrowDown, ArrowUp, CircleCheck, CircleAlert, KeyRound, Plus, Trash2, Zap } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Badge, Card, CardContent, Input, Label, Select } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';

export type ProviderKind = 'OPENAI' | 'ANTHROPIC' | 'GEMINI' | 'DEEPSEEK' | 'OLLAMA' | 'CUSTOM';
export interface CatalogEntry { kind: ProviderKind; label: string; keyRequired: boolean; keyUrl: string | null; note: string; defaultBaseUrl: string | null; baseUrl: string | null }
export interface AiProvider {
  id: string; kind: ProviderKind; label: string; model: string; baseUrl: string | null; hasKey: boolean;
  priority: number; enabled: boolean; lastError: string | null; lastUsedAt: string | null;
}
export interface AiProvidersResponse {
  providers: AiProvider[];
  active: { engine: 'workspace' | 'claude' | 'free'; label: string } | null;
  server: { pro: string | null; free: string | null; freeModel: string | null };
}

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

/** Typing a model id stays possible: lists can lag behind new releases, and local servers may not list at all. */
export function AddProviderDialog({ open, onOpenChange, base, catalog, onAdded }: {
  open: boolean; onOpenChange: (o: boolean) => void; base: string; catalog: CatalogEntry[]; onAdded: () => void;
}) {
  const [kind, setKind] = React.useState<ProviderKind>('GEMINI');
  const [apiKey, setApiKey] = React.useState('');
  const [baseUrl, setBaseUrl] = React.useState('');
  const [model, setModel] = React.useState('');
  const [models, setModels] = React.useState<string[] | null>(null);
  const [busy, setBusy] = React.useState<'models' | 'save' | null>(null);
  const def = catalog.find((c) => c.kind === kind);
  const needsUrl = kind === 'OLLAMA' || kind === 'CUSTOM';

  React.useEffect(() => {
    setModels(null); setModel(''); setApiKey('');
    setBaseUrl(kind === 'OLLAMA' ? (def?.defaultBaseUrl ?? '') : '');
    if (kind === 'OLLAMA') setModel('qwen2.5:3b');
  }, [kind, def?.defaultBaseUrl]);

  const probe = { kind, apiKey: apiKey || undefined, baseUrl: needsUrl ? baseUrl || undefined : undefined };
  async function loadModels() {
    setBusy('models');
    try {
      const r = await api<{ models: string[] }>(`${base}/models`, { method: 'POST', body: probe });
      setModels(r.models);
      if (!r.models.length) toast.message('No chat models found. Type the model name instead.');
      else if (!model) setModel(r.models[0]);
    } catch (e) { fail(e); } finally { setBusy(null); }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy('save');
    try {
      await api(base, { method: 'POST', body: { ...probe, model } });
      toast.success(`${def?.label} connected`);
      onAdded();
      onOpenChange(false);
    } catch (err) { fail(err); } finally { setBusy(null); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Connect an AI model" description="Use your own account. The key is stored encrypted and is never shown again.">
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ai-kind">Provider</Label>
            <Select id="ai-kind" className="w-full" value={kind} onChange={(e) => setKind(e.target.value as ProviderKind)}>
              {catalog.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
            </Select>
            {def && <p className="text-xs text-muted-foreground">{def.note}</p>}
          </div>
          {needsUrl && (
            <div className="space-y-1.5">
              <Label htmlFor="ai-url">API base URL</Label>
              <Input id="ai-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://openrouter.ai/api/v1" required />
              {kind === 'OLLAMA' && <p className="text-xs text-muted-foreground">Install Ollama, then run <code>ollama pull qwen2.5:3b</code> on the server.</p>}
            </div>
          )}
          {kind !== 'OLLAMA' && (
            <div className="space-y-1.5">
              <Label htmlFor="ai-key">API key{def?.keyRequired ? '' : ' (optional)'}</Label>
              <Input id="ai-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} required={def?.keyRequired} maxLength={400} />
              {def?.keyUrl && <p className="text-xs text-muted-foreground">Get one at <a className="text-primary underline-offset-4 hover:underline" href={def.keyUrl} target="_blank" rel="noreferrer noopener">{new URL(def.keyUrl).host}</a></p>}
            </div>
          )}
          <div className="space-y-1.5">
            <div className="flex items-end justify-between gap-2">
              <Label htmlFor="ai-model">Model</Label>
              <Button type="button" size="sm" variant="outline" onClick={loadModels} disabled={busy !== null || (def?.keyRequired && !apiKey) || (needsUrl && !baseUrl)}>
                {busy === 'models' ? 'Loading…' : 'Load models'}
              </Button>
            </div>
            <Input id="ai-model" list="ai-models" value={model} onChange={(e) => setModel(e.target.value)} required maxLength={120} placeholder="Pick from the list or type a model id" />
            <datalist id="ai-models">{models?.map((m) => <option key={m} value={m} />)}</datalist>
            {models && <p className="text-xs text-muted-foreground">{models.length} models available with this key.</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy !== null || !model}>{busy === 'save' ? 'Saving…' : 'Connect'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProviderRow({ p, i, n, base, canManage, onChange, onMove }: { p: AiProvider; i: number; n: number; base: string; canManage: boolean; onChange: () => void; onMove: (d: -1 | 1) => void }) {
  const [testing, setTesting] = React.useState(false);
  const [newKey, setNewKey] = React.useState<string | null>(null);
  const patch = async (body: Record<string, unknown>, ok?: string) => {
    try { await api(`${base}/${p.id}`, { method: 'PATCH', body }); if (ok) toast.success(ok); onChange(); } catch (e) { fail(e); }
  };
  async function test() {
    setTesting(true);
    try {
      const r = await api<{ ok: boolean; ms: number; message?: string }>(`${base}/${p.id}/test`, { method: 'POST' });
      if (r.ok) toast.success(`${p.label} answered in ${(r.ms / 1000).toFixed(1)} s`);
      else toast.error(r.message ?? 'Test failed');
      onChange();
    } catch (e) { fail(e); } finally { setTesting(false); }
  }
  async function remove() {
    if (!confirm(`Remove ${p.label} (${p.model})? Its key is deleted.`)) return;
    try { await api(`${base}/${p.id}`, { method: 'DELETE' }); toast.success('Removed'); onChange(); } catch (e) { fail(e); }
  }
  return (
    <li className="min-w-0 space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular" aria-label={`Order ${i + 1}`}>{i + 1}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{p.label}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">{p.model}{p.baseUrl ? ` · ${p.baseUrl}` : ''}</span>
        </span>
        {!p.enabled ? <Badge tone="outline">Off</Badge> : p.lastError ? <Badge tone="warning"><CircleAlert className="size-3" /> Error</Badge> : p.lastUsedAt ? <Badge tone="success"><CircleCheck className="size-3" /> Working</Badge> : <Badge>Not tested</Badge>}
        {p.hasKey && <KeyRound className="size-3.5 text-muted-foreground" aria-label="Key saved" />}
      </div>
      {p.lastError && p.enabled && <p className="text-xs text-muted-foreground">Last error: {p.lastError}</p>}
      {canManage && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={test} disabled={testing}><Zap /> {testing ? 'Testing…' : 'Test'}</Button>
          <Button size="sm" variant="ghost" onClick={() => patch({ enabled: !p.enabled })}>{p.enabled ? 'Turn off' : 'Turn on'}</Button>
          <Button size="icon" variant="ghost" className="size-8" aria-label={`Move ${p.label} up`} disabled={i === 0} onClick={() => onMove(-1)}><ArrowUp /></Button>
          <Button size="icon" variant="ghost" className="size-8" aria-label={`Move ${p.label} down`} disabled={i === n - 1} onClick={() => onMove(1)}><ArrowDown /></Button>
          {p.kind !== 'OLLAMA' && (newKey === null
            ? <Button size="sm" variant="ghost" onClick={() => setNewKey('')}>Replace key</Button>
            : (
              <form className="flex min-w-0 flex-1 gap-1.5" onSubmit={(e) => { e.preventDefault(); patch({ apiKey: newKey }, 'Key replaced').then(() => setNewKey(null)); }}>
                <Input type="password" autoComplete="off" aria-label="New API key" className="h-8 min-w-0 flex-1" value={newKey} onChange={(e) => setNewKey(e.target.value)} minLength={8} required />
                <Button size="sm" type="submit">Save</Button>
              </form>
            ))}
          <Button size="icon" variant="ghost" className="ml-auto size-8 text-destructive" aria-label={`Remove ${p.label}`} onClick={remove}><Trash2 /></Button>
        </div>
      )}
    </li>
  );
}

export function ProviderList({ data, base, canManage, onChange, onAdd }: { data: AiProvidersResponse; base: string; canManage: boolean; onChange: () => void; onAdd: () => void }) {
  // Rewrites priorities as 0..n-1 in the new order, so ties and gaps never make the order ambiguous.
  async function move(i: number, d: -1 | 1) {
    const order = [...data.providers];
    [order[i], order[i + d]] = [order[i + d], order[i]];
    try {
      await Promise.all(order.map((p, k) => (p.priority === k ? null : api(`${base}/${p.id}`, { method: 'PATCH', body: { priority: k } }))));
      onChange();
    } catch (e) { fail(e); }
  }
  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">In use now</p>
            <p className="text-sm text-muted-foreground">{data.active ? data.active.label : 'No AI model: features use built-in rules and templates.'}</p>
          </div>
          {canManage && <Button onClick={onAdd}><Plus /> Connect a model</Button>}
        </div>
        {data.providers.length > 0 ? (
          <ol className="space-y-2" aria-label="Connected AI models">
            {data.providers.map((p, i) => <ProviderRow key={p.id} p={p} i={i} n={data.providers.length} base={base} canManage={canManage} onChange={onChange} onMove={(d) => move(i, d)} />)}
          </ol>
        ) : (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            No models connected yet.{data.server.free ? ` The server's free model (${data.server.freeModel}) is used meanwhile.` : ''}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          The first working model is used; if it fails (limit reached, key revoked) the next one is tried, then the server default, then built-in rules.
          Whatever model writes, CVs, cover letters and proposals only contain facts from your CV.
        </p>
      </CardContent>
    </Card>
  );
}
