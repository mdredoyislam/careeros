'use client';

import useSWR from 'swr';
import { Select } from '@/components/ui/primitives';

interface CvRow { id: string; title: string }
interface VersionRow { id: string; number: number; jobTitle: string | null; createdAt: string }

/** Two-step pick (CV, then version) against the CV module's API. Versions are immutable, so the id is stable. */
export function CvVersionPicker({ workspaceId, cvId, onCvChange, value, onChange, disabled }: {
  workspaceId: string; cvId: string; onCvChange: (id: string) => void; value: string; onChange: (id: string) => void; disabled?: boolean;
}) {
  const cvs = useSWR<CvRow[]>(`/workspaces/${workspaceId}/cvs`);
  const versions = useSWR<VersionRow[]>(cvId ? `/workspaces/${workspaceId}/cvs/${cvId}/versions` : null);

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Select aria-label="CV" className="w-full" value={cvId} disabled={disabled || !cvs.data?.length} onChange={(e) => { onCvChange(e.target.value); onChange(''); }}>
        <option value="">{cvs.data?.length === 0 ? 'No CVs yet' : 'Choose a CV…'}</option>
        {cvs.data?.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
      </Select>
      <Select aria-label="CV version" className="w-full" value={value} disabled={disabled || !versions.data?.length} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a version…</option>
        {versions.data?.map((v, i) => <option key={v.id} value={v.id}>v{v.number}{i === 0 ? ' (latest)' : ''}{v.jobTitle ? ` · ${v.jobTitle}` : ''}</option>)}
      </Select>
    </div>
  );
}
