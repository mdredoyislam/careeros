'use client';

import { FileUp, Upload } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Input, Label } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { CvDetail, CvVersion } from './types';

export const ACCEPT = '.pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain';
const MAX = 5 * 1024 * 1024;

export interface ImportInfo { engine: 'ai' | 'rules'; dropped: string[]; kept: string[] }
export type ImportedNew = CvDetail & { import: ImportInfo };
export type ImportedInto = CvVersion & { previous: number; import: ImportInfo };

function check(f: File): string | null {
  if (f.size > MAX) return 'That file is larger than 5 MB';
  if (!/\.(pdf|docx|txt)$/i.test(f.name)) return /\.doc$/i.test(f.name) ? 'Save it as .docx or PDF first' : 'Upload a PDF, Word (.docx) or .txt file';
  return null;
}

/** Tells the user what happened, including anything the fact check left out. */
export function reportImport(i: ImportInfo, what: string) {
  const how = i.engine === 'ai' ? 'with AI' : 'with built-in rules';
  const notes = [
    i.dropped.length ? `${i.dropped.length} item(s) left out because the file doesn’t say them` : '',
    i.kept.length ? `kept your ${i.kept.slice(0, 4).join(', ')} (not in the file)` : '',
  ].filter(Boolean).join(' · ');
  toast.success(`${what} ${how}. Check each section and fix anything it missed.`, notes ? { description: notes } : undefined);
}

function Drop({ file, onFile, disabled }: { file: File | null; onFile: (f: File | null) => void; disabled?: boolean }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const pick = (f?: File | null) => {
    if (!f) return;
    const err = check(f);
    if (err) { toast.error(err); return; }
    onFile(f);
  };
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) pick(e.dataTransfer.files[0]); }}
      className={cn('flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition', over && 'border-primary bg-primary/5')}
    >
      <FileUp className="size-6 text-muted-foreground" aria-hidden />
      {file
        ? <p className="max-w-full truncate text-sm font-medium">{file.name} <span className="font-normal text-muted-foreground">· {(file.size / 1024).toFixed(0)} KB</span></p>
        : <p className="text-sm text-muted-foreground">Drop your CV here, or</p>}
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => ref.current?.click()}>{file ? 'Choose another file' : 'Choose a file'}</Button>
      <p className="text-xs text-muted-foreground">PDF, Word (.docx) or .txt, up to 5 MB. Scanned images can’t be read.</p>
      <input ref={ref} type="file" accept={ACCEPT} className="sr-only" aria-label="CV file" tabIndex={-1}
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}

/** "Upload a CV" from the CV list: makes a new CV. */
export function ImportNewDialog({ open, onOpenChange, path, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; path: string; onDone: (cv: ImportedNew) => void }) {
  const [file, setFile] = React.useState<File | null>(null);
  const [title, setTitle] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (!open) { setFile(null); setTitle(''); } }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    const body = new FormData();
    if (title.trim()) body.append('title', title.trim());
    body.append('file', file);
    setBusy(true);
    try {
      const cv = await api<ImportedNew>(`${path}/import`, { method: 'POST', body });
      reportImport(cv.import, 'CV imported');
      onDone(cv);
    } catch (err) {
      toast.error(err instanceof ApiError ? (err.status === 413 ? 'That file is larger than 5 MB' : err.message) : 'Upload failed');
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Upload a CV" description="We read your existing CV and fill in the builder. Nothing is added that your file doesn’t say.">
        <form onSubmit={submit} className="space-y-4">
          <Drop file={file} onFile={setFile} disabled={busy} />
          <div className="space-y-1.5">
            <Label htmlFor="imp-title">Title (optional)</Label>
            <Input id="imp-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="Defaults to your name" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!file || busy}><Upload /> {busy ? 'Reading your CV…' : 'Import'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Update from file" in the editor: the file becomes a new version; the current one stays restorable. */
export function ImportIntoDialog({ open, onOpenChange, base, version, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; base: string; version?: number; onDone: (v: ImportedInto) => void }) {
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (!open) setFile(null); }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    const body = new FormData();
    body.append('file', file);
    setBusy(true);
    try {
      const v = await api<ImportedInto>(`${base}/import`, { method: 'POST', body });
      reportImport(v.import, `Updated to version ${v.number}`);
      onDone(v);
    } catch (err) {
      toast.error(err instanceof ApiError ? (err.status === 413 ? 'That file is larger than 5 MB' : err.message) : 'Upload failed');
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Update from a file" description="Upload your latest CV. Sections in the file replace this CV’s; sections the file doesn’t have are kept.">
        <form onSubmit={submit} className="space-y-4">
          <Drop file={file} onFile={setFile} disabled={busy} />
          <p className="text-xs text-muted-foreground">This saves a new version{version ? ` after v${version}` : ''}. You can restore the old one from Version history.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!file || busy}><Upload /> {busy ? 'Reading your CV…' : 'Update CV'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
