'use client';

import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import * as React from 'react';
import useSWR from 'swr';
import { CvDocument } from '@/components/cv/cv-document';
import { normalize, type CvDetail, type CvVersion } from '@/components/cv/types';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/primitives';

// This route renders inside the app shell, so print CSS hides everything but the CV sheet.
const PRINT_CSS = `
@page { size: A4; margin: 14mm 16mm; }
@media print {
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  .cv-print, .cv-print * { visibility: visible !important; }
  .cv-print { position: absolute; inset: 0 auto auto 0; width: 100%; margin: 0 !important; padding: 0 !important; border: 0 !important; box-shadow: none !important; }
  .cv-print a { color: inherit; text-decoration: none; }
}`;

function PrintView() {
  const { workspaceId, cvId } = useParams<{ workspaceId: string; cvId: string }>();
  const v = Number(useSearchParams().get('v')) || null;
  const base = `/workspaces/${workspaceId}/cvs/${cvId}`;
  const cv = useSWR<CvDetail>(base);
  const version = useSWR<CvVersion>(v ? `${base}/versions/${v}` : null);
  const content = v ? version.data?.content : cv.data?.latest.content;
  const ready = !!content && !!cv.data;
  const printed = React.useRef(false);

  React.useEffect(() => {
    if (!ready || printed.current) return;
    printed.current = true;
    if (cv.data) document.title = cv.data.title;
    // Let fonts and layout settle before the dialog snapshots the page.
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, [ready, cv.data]);

  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" size="sm" asChild><Link href={`/w/${workspaceId}/cv/${cvId}`}><ArrowLeft /> Back to editor</Link></Button>
        <div className="flex items-center gap-2">
          <p className="hidden text-sm text-muted-foreground sm:block">Choose “Save as PDF” in the print dialog.</p>
          <Button size="sm" onClick={() => window.print()} disabled={!ready}><Printer /> Print / Save PDF</Button>
        </div>
      </div>
      {!ready ? <Skeleton className="mx-auto h-[70vh] max-w-[210mm]" /> : (
        <div className="cv-print mx-auto max-w-[210mm] rounded-sm border bg-white shadow-lg">
          <CvDocument content={normalize(content)} template={cv.data!.template} className="p-6 sm:p-[16mm]" />
        </div>
      )}
    </>
  );
}

export default function CvPrintPage() {
  return <React.Suspense fallback={<Skeleton className="mx-auto h-[70vh] max-w-[210mm]" />}><PrintView /></React.Suspense>;
}
