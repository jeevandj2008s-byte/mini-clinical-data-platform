'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';
import type {
  ImportJobReportResponse,
  ImportJobStatusResponse,
} from '@/lib/types';
import { GlassCard } from '@/components/GlassPrimitives';

const REQUIRED_FILES = [
  'patients.csv',
  'conditions.csv',
  'medications.csv',
  'observations.csv',
] as const;

type RequiredCsvName = (typeof REQUIRED_FILES)[number];

export function CsvImportPanel({
  onImportComplete,
}: {
  onImportComplete?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selected, setSelected] = useState<Partial<Record<RequiredCsvName, File>>>({});
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'processing' | 'done' | 'error'>('idle');
  const [jobStatus, setJobStatus] = useState<ImportJobStatusResponse | null>(null);
  const [report, setReport] = useState<ImportJobReportResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    const next: Partial<Record<RequiredCsvName, File>> = { ...selected };
    const unrecognized: string[] = [];

    for (const file of Array.from(fileList)) {
      const name = file.name.trim() as RequiredCsvName;
      if ((REQUIRED_FILES as readonly string[]).includes(name)) {
        next[name] = file;
      } else {
        unrecognized.push(file.name);
      }
    }

    setSelected(next);
    if (unrecognized.length > 0) {
      setErrorMsg(
        `Ignored unsupported file(s): ${unrecognized.join(', ')}. Expected: ${REQUIRED_FILES.join(', ')}.`,
      );
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    handleFiles(e.dataTransfer.files);
  }

  const allSelected = REQUIRED_FILES.every((name) => Boolean(selected[name]));

  async function pollJob(jobId: string) {
    const pollIntervalMs = 700;
    const maxAttempts = 300;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const res = await fetch(`/api/import/status/${encodeURIComponent(jobId)}`, {
        cache: 'no-store',
      });
      const payload = (await res.json().catch(() => null)) as
        | (ImportJobStatusResponse & { detail?: string })
        | null;

      if (!res.ok || !payload) {
        throw new Error(payload?.detail || 'Unable to check import job status.');
      }

      setJobStatus(payload);

      if (payload.status === 'failed') {
        throw new Error(payload.error || 'Pipeline processing failed.');
      }

      if (payload.status === 'completed') {
        const repRes = await fetch(`/api/import/report/${encodeURIComponent(jobId)}`, {
          cache: 'no-store',
        });
        const repJson = (await repRes.json().catch(() => null)) as
          | (ImportJobReportResponse & { detail?: string })
          | null;
        if (!repRes.ok || !repJson) {
          throw new Error(repJson?.detail || 'Completed import report could not be loaded.');
        }
        setReport(repJson);
        setPhase('done');
        onImportComplete?.();
        window.dispatchEvent(new CustomEvent('clinical-data-updated'));
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
    throw new Error('Pipeline job polling timed out.');
  }

  async function handleStartImport() {
    if (!allSelected) {
      setErrorMsg(`Select all 4 required CSV files: ${REQUIRED_FILES.join(', ')}.`);
      return;
    }

    setErrorMsg(null);
    setReport(null);
    setJobStatus(null);
    setUploadProgress(0);
    setPhase('uploading');

    const formData = new FormData();
    for (const fname of REQUIRED_FILES) {
      const f = selected[fname];
      if (f) formData.append('files', f, fname);
    }

    try {
      const startPayload = await new Promise<ImportJobStatusResponse>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/import/upload');
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          let parsed: Record<string, unknown> | null = null;
          try {
            parsed = JSON.parse(xhr.responseText);
          } catch {
            parsed = null;
          }
          if (xhr.status >= 200 && xhr.status < 300 && parsed) {
            resolve(parsed as unknown as ImportJobStatusResponse);
          } else {
            const detail =
              (parsed?.detail as string | undefined) ||
              `Upload rejected with HTTP ${xhr.status}.`;
            reject(new Error(detail));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading CSV files.'));
        xhr.send(formData);
      });

      setUploadProgress(100);
      setPhase('processing');
      setJobStatus(startPayload);
      await pollJob(startPayload.job_id);
    } catch (err) {
      setPhase('error');
      setErrorMsg(err instanceof Error ? err.message : 'CSV import failed.');
    }
  }

  return (
    <GlassCard data-reveal>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
            CSV dataset upload & pipeline runner
          </h2>
          <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
            Upload synthetic <code className="font-mono">patients.csv</code>,{' '}
            <code className="font-mono">conditions.csv</code>,{' '}
            <code className="font-mono">medications.csv</code>, and{' '}
            <code className="font-mono">observations.csv</code> to run ingestion, normalization, de-identification, and refresh all charts.
          </p>
        </div>
        <button
          type="button"
          onClick={handleStartImport}
          disabled={!allSelected || phase === 'uploading' || phase === 'processing'}
          className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-5 text-[13.5px] font-semibold transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
          style={{
            background: 'var(--accent)',
            color: 'var(--accent-text)',
            boxShadow: '0 10px 24px -10px var(--accent)',
          }}
        >
          {phase === 'uploading' || phase === 'processing' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <UploadCloud className="h-4 w-4" strokeWidth={2} />
          )}
          {phase === 'uploading'
            ? `Uploading ${uploadProgress}%`
            : phase === 'processing'
              ? 'Processing pipeline…'
              : 'Upload & Run Pipeline'}
        </button>
      </div>

      {/* Dropzone & 4-file status grid */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className="surface-inset cursor-pointer rounded-[14px] border border-dashed p-4 transition-colors hover:bg-white/[0.04]"
        style={{ borderColor: 'var(--border-glass)' }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".csv"
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {REQUIRED_FILES.map((fname) => {
            const file = selected[fname];
            return (
              <div
                key={fname}
                className="flex items-center gap-2.5 rounded-[12px] px-3 py-2.5"
                style={{
                  background: 'var(--surface-track)',
                  border: file
                    ? '1px solid color-mix(in srgb, var(--accent) 45%, transparent)'
                    : '1px solid transparent',
                }}
              >
                <FileSpreadsheet
                  className="h-4 w-4 shrink-0"
                  style={{ color: file ? 'var(--accent)' : 'var(--text-subtle)' }}
                />
                <div className="min-w-0">
                  <p className="truncate font-mono text-[12px] font-semibold" style={{ color: 'var(--text-main)' }}>
                    {fname}
                  </p>
                  <p className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {file ? `${(file.size / 1024).toFixed(1)} KB ready` : 'Click or drop file'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Upload / Processing Progress */}
      {(phase === 'uploading' || phase === 'processing') && (
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between text-[12.5px]">
            <span className="font-medium" style={{ color: 'var(--text-main)' }}>
              {phase === 'uploading'
                ? 'Uploading CSV files to backend…'
                : jobStatus?.stage || 'Executing clinical pipeline…'}
            </span>
            <span className="font-mono tabular-nums" style={{ color: 'var(--accent)' }}>
              {phase === 'uploading' ? `${uploadProgress}%` : `${jobStatus?.progress ?? 15}%`}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface-track)' }}>
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${phase === 'uploading' ? uploadProgress : (jobStatus?.progress ?? 15)}%`,
                background: 'var(--accent)',
              }}
            />
          </div>
        </div>
      )}

      {/* Error */}
      {errorMsg && (
        <div
          className="mt-4 flex items-start gap-3 rounded-[14px] border p-3.5"
          style={{
            background: 'var(--warning-soft)',
            borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
          }}
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
          <p className="text-[13px]" style={{ color: 'var(--text-main)' }}>
            {errorMsg}
          </p>
        </div>
      )}

      {/* Completed scrubbed report */}
      {phase === 'done' && report && (
        <div
          className="mt-4 rounded-[14px] border p-4"
          style={{
            background: 'var(--accent-soft)',
            borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
          }}
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--accent)' }} />
              <span className="text-[13.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                Import completed & dashboard refreshed
              </span>
            </div>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
              style={{ background: 'var(--surface-inset)', color: 'var(--accent)' }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Privacy Audit: {report.privacy_audit_status}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5 text-[12px] sm:grid-cols-4">
            <div className="surface-inset rounded-lg px-3 py-2">
              <p style={{ color: 'var(--text-muted)' }}>Patients loaded</p>
              <p className="font-mono text-[14px] font-semibold tabular-nums" style={{ color: 'var(--text-main)' }}>
                {(report.loaded_per_table.stg_patients ?? 0).toLocaleString()}
              </p>
            </div>
            <div className="surface-inset rounded-lg px-3 py-2">
              <p style={{ color: 'var(--text-muted)' }}>Normalized updates</p>
              <p className="font-mono text-[14px] font-semibold tabular-nums" style={{ color: 'var(--text-main)' }}>
                {report.normalization.total_rows_affected.toLocaleString()}
              </p>
            </div>
            <div className="surface-inset rounded-lg px-3 py-2">
              <p style={{ color: 'var(--text-muted)' }}>Rejected rows</p>
              <p className="font-mono text-[14px] font-semibold tabular-nums" style={{ color: 'var(--warning)' }}>
                {report.rejections.total_rows_rejected.toLocaleString()}
              </p>
            </div>
            <div className="surface-inset rounded-lg px-3 py-2">
              <p style={{ color: 'var(--text-muted)' }}>Research cohort</p>
              <p className="font-mono text-[14px] font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                {report.research_count !== null ? report.research_count.toLocaleString() : 'Suppressed (<10)'}
              </p>
            </div>
          </div>
        </div>
      )}
    </GlassCard>
  );
}
