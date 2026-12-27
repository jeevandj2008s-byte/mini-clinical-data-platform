'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Loader2,
  Play,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import type {
  ExploreTab,
  LabOperator,
  QuerySuccessResponse,
} from '@/lib/types';
import {
  ACCEPTED_LAB_OPERATORS,
  buildQueryUrl,
  validateDiagnosisInput,
  validateDrugInput,
  validateLabInput,
} from '@/lib/privacy';
import { EXPLORE_EXAMPLES } from '@/lib/reference-data';
import {
  AnimatedNumber,
  GlassCard,
  PageHeader,
  SegmentedControl,
  SuppressedState,
} from '@/components/GlassPrimitives';

type QueryResultState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'success'; data: QuerySuccessResponse; requestUrl: string }
  | { kind: 'suppressed'; message: string; status: number }
  | { kind: 'invalid'; message: string; status?: number }
  | { kind: 'offline'; message: string };

const TAB_OPTIONS: Array<{ value: ExploreTab; label: string }> = [
  { value: 'diagnosis', label: 'Diagnosis' },
  { value: 'lab', label: 'Lab' },
  { value: 'drug', label: 'Drug' },
];

const OP_LABELS: Record<LabOperator, string> = {
  gt: 'gt (>)',
  gte: 'gte (≥)',
  lt: 'lt (<)',
  lte: 'lte (≤)',
  eq: 'eq (=)',
};

export function ExploreView() {
  const [tab, setTab] = useState<ExploreTab>('diagnosis');

  // Form states (intentionally NOT saved to localStorage or history)
  const [diagnosisCode, setDiagnosisCode] = useState('44054006');
  const [labCode, setLabCode] = useState('4548-4');
  const [labOp, setLabOp] = useState<LabOperator>('gt');
  const [labValue, setLabValue] = useState('5.7');
  const [labUnits, setLabUnits] = useState('%');
  const [drugName, setDrugName] = useState('metformin');

  const [result, setResult] = useState<QueryResultState>({ kind: 'idle' });

  function switchTab(next: ExploreTab) {
    setTab(next);
    setResult({ kind: 'idle' });
  }

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();

    let url = '';
    if (tab === 'diagnosis') {
      const err = validateDiagnosisInput(diagnosisCode);
      if (err) {
        setResult({ kind: 'invalid', message: err });
        return;
      }
      url = buildQueryUrl('/api/query/diagnosis', { code: diagnosisCode });
    } else if (tab === 'lab') {
      const err = validateLabInput({
        code: labCode,
        op: labOp,
        value: labValue,
        units: labUnits,
      });
      if (err) {
        setResult({ kind: 'invalid', message: err });
        return;
      }
      url = buildQueryUrl('/api/query/lab', {
        code: labCode,
        op: labOp,
        value: labValue,
        units: labUnits,
      });
    } else {
      const err = validateDrugInput(drugName);
      if (err) {
        setResult({ kind: 'invalid', message: err });
        return;
      }
      url = buildQueryUrl('/api/query/drug', { generic_name: drugName });
    }

    setResult({ kind: 'loading' });

    try {
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      const payload = await res.json().catch(() => null);

      if (res.status === 403) {
        setResult({
          kind: 'suppressed',
          status: 403,
          message:
            payload?.detail ||
            payload?.message ||
            'Result suppressed to protect patient privacy (fewer than 10 matching patients).',
        });
        return;
      }

      if (res.status === 503) {
        setResult({
          kind: 'offline',
          message:
            payload?.detail ||
            payload?.message ||
            'The clinical API backend is offline or unreachable.',
        });
        return;
      }

      if (!res.ok) {
        setResult({
          kind: 'invalid',
          status: res.status,
          message:
            payload?.detail ||
            payload?.message ||
            `Query rejected with status ${res.status}.`,
        });
        return;
      }

      setResult({
        kind: 'success',
        data: payload as QuerySuccessResponse,
        requestUrl: url.replace('/api/query/', '/query/'),
      });
    } catch {
      setResult({
        kind: 'offline',
        message: 'Network error: unable to reach the server endpoint.',
      });
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        line1="Query"
        line2="Explorer"
        kpis={[
          {
            icon: <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />,
            value: 10,
            label: 'Suppression threshold (k)',
          },
          {
            icon: <FlaskConical className="h-5 w-5" strokeWidth={1.75} />,
            value: 3,
            label: 'Aggregate query modes',
          },
        ]}
        rightSlot={
          <SegmentedControl
            options={TAB_OPTIONS}
            value={tab}
            onChange={switchTab}
            ariaLabel="Query type"
          />
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        {/* Query Form */}
        <GlassCard data-reveal className="flex flex-col justify-between lg:col-span-6">
          <div className="mb-4">
            <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
              {tab === 'diagnosis'
                ? 'Diagnosis query'
                : tab === 'lab'
                  ? 'Lab observation query'
                  : 'Generic medication query'}
            </h2>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--text-muted)' }}>
              Queries execute only when you press Run. Example chips populate inputs without sending a request. No query history is saved.
            </p>
          </div>

          <form onSubmit={handleRun} className="space-y-4" noValidate>
            {tab === 'diagnosis' ? (
              <div className="space-y-2">
                <label
                  htmlFor="diagnosis-code-input"
                  className="block text-[13px] font-medium"
                  style={{ color: 'var(--text-main)' }}
                >
                  SNOMED CT code or description
                </label>
                <input
                  id="diagnosis-code-input"
                  type="text"
                  value={diagnosisCode}
                  onChange={(e) => setDiagnosisCode(e.target.value)}
                  placeholder="e.g. 44054006 or Type 2 diabetes"
                  className="surface-inset h-11 w-full rounded-full px-4 text-[14px] outline-none focus-visible:outline-2"
                  style={{ color: 'var(--text-main)' }}
                />
                <div className="pt-1">
                  <span className="mr-2 text-[12px]" style={{ color: 'var(--text-subtle)' }}>
                    Examples:
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {EXPLORE_EXAMPLES.diagnosis.map((ex) => (
                      <button
                        key={ex.code}
                        type="button"
                        onClick={() => setDiagnosisCode(ex.code)}
                        className="surface-inset rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-white/10 cursor-pointer"
                        style={{ color: 'var(--text-main)' }}
                      >
                        {ex.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {tab === 'lab' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="lab-code-input"
                      className="block text-[13px] font-medium"
                      style={{ color: 'var(--text-main)' }}
                    >
                      LOINC code
                    </label>
                    <input
                      id="lab-code-input"
                      type="text"
                      value={labCode}
                      onChange={(e) => setLabCode(e.target.value)}
                      placeholder="4548-4"
                      className="surface-inset h-11 w-full rounded-full px-4 font-mono text-[13.5px] outline-none"
                      style={{ color: 'var(--text-main)' }}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="lab-op-select"
                      className="block text-[13px] font-medium"
                      style={{ color: 'var(--text-main)' }}
                    >
                      Operator
                    </label>
                    <select
                      id="lab-op-select"
                      value={labOp}
                      onChange={(e) => setLabOp(e.target.value as LabOperator)}
                      className="surface-inset h-11 w-full rounded-full px-4 text-[14px] outline-none cursor-pointer"
                      style={{
                        color: 'var(--text-main)',
                        background: 'var(--surface-inset)',
                      }}
                    >
                      {ACCEPTED_LAB_OPERATORS.map((op) => (
                        <option key={op} value={op} style={{ color: '#1a2422', background: '#fcfff2' }}>
                          {OP_LABELS[op]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="lab-value-input"
                      className="block text-[13px] font-medium"
                      style={{ color: 'var(--text-main)' }}
                    >
                      Threshold value
                    </label>
                    <input
                      id="lab-value-input"
                      type="text"
                      inputMode="decimal"
                      value={labValue}
                      onChange={(e) => setLabValue(e.target.value)}
                      placeholder="5.7"
                      className="surface-inset h-11 w-full rounded-full px-4 font-mono text-[13.5px] tabular-nums outline-none"
                      style={{ color: 'var(--text-main)' }}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="lab-units-input"
                      className="block text-[13px] font-medium"
                      style={{ color: 'var(--text-main)' }}
                    >
                      Units
                    </label>
                    <input
                      id="lab-units-input"
                      type="text"
                      value={labUnits}
                      onChange={(e) => setLabUnits(e.target.value)}
                      placeholder="%"
                      className="surface-inset h-11 w-full rounded-full px-4 font-mono text-[13.5px] outline-none"
                      style={{ color: 'var(--text-main)' }}
                    />
                  </div>
                </div>

                <div>
                  <span className="text-[12px]" style={{ color: 'var(--text-subtle)' }}>
                    Examples (fills form only):
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {EXPLORE_EXAMPLES.lab.map((ex) => (
                      <button
                        key={ex.label}
                        type="button"
                        onClick={() => {
                          setLabCode(ex.code);
                          setLabOp(ex.op);
                          setLabValue(ex.value);
                          setLabUnits(ex.units);
                        }}
                        className="surface-inset rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-white/10 cursor-pointer"
                        style={{ color: 'var(--text-main)' }}
                      >
                        {ex.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {tab === 'drug' ? (
              <div className="space-y-2">
                <label
                  htmlFor="drug-name-input"
                  className="block text-[13px] font-medium"
                  style={{ color: 'var(--text-main)' }}
                >
                  Generic medication name
                </label>
                <input
                  id="drug-name-input"
                  type="text"
                  value={drugName}
                  onChange={(e) => setDrugName(e.target.value)}
                  placeholder="e.g. metformin"
                  className="surface-inset h-11 w-full rounded-full px-4 text-[14px] outline-none"
                  style={{ color: 'var(--text-main)' }}
                />
                <div className="pt-1">
                  <span className="text-[12px]" style={{ color: 'var(--text-subtle)' }}>
                    Examples:
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {EXPLORE_EXAMPLES.drug.map((ex) => (
                      <button
                        key={ex.generic_name}
                        type="button"
                        onClick={() => setDrugName(ex.generic_name)}
                        className="surface-inset rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-white/10 cursor-pointer"
                        style={{ color: 'var(--text-main)' }}
                      >
                        {ex.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 pt-2">
              <span className="text-[12px]" style={{ color: 'var(--text-subtle)' }}>
                Encoded safely via URLSearchParams
              </span>
              <button
                type="submit"
                disabled={result.kind === 'loading'}
                className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full px-6 text-[14px] font-semibold transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                style={{
                  background: 'var(--accent)',
                  color: 'var(--accent-text)',
                  boxShadow: '0 10px 24px -10px var(--accent)',
                }}
              >
                {result.kind === 'loading' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
                Run
              </button>
            </div>
          </form>
        </GlassCard>

        {/* Result Card */}
        <GlassCard data-reveal className="lg:col-span-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
              Aggregate result
            </h2>
            {result.kind === 'success' ? (
              <span
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold"
                style={{ color: 'var(--accent)' }}
              >
                <CheckCircle2 className="h-4 w-4" />
                HTTP 200
              </span>
            ) : result.kind === 'suppressed' ? (
              <span
                className="text-[12px] font-semibold"
                style={{ color: 'var(--warning)' }}
              >
                HTTP 403
              </span>
            ) : null}
          </div>

          {result.kind === 'idle' ? (
            <div className="surface-inset flex min-h-[210px] flex-col items-center justify-center rounded-[14px] p-6 text-center">
              <FlaskConical
                className="mb-3 h-7 w-7 opacity-60"
                style={{ color: 'var(--text-muted)' }}
                strokeWidth={1.6}
              />
              <p className="text-[14px] font-medium" style={{ color: 'var(--text-main)' }}>
                Ready to execute
              </p>
              <p
                className="mt-1 max-w-[340px] text-[12.5px] leading-relaxed"
                style={{ color: 'var(--text-muted)' }}
              >
                Choose parameters or click an example chip to populate the form, then press Run to request an aggregate count.
              </p>
            </div>
          ) : null}

          {result.kind === 'loading' ? (
            <div className="surface-inset flex min-h-[210px] flex-col items-center justify-center rounded-[14px] p-6 text-center">
              <Loader2
                className="mb-3 h-7 w-7 animate-spin"
                style={{ color: 'var(--accent)' }}
              />
              <p className="text-[14px] font-medium" style={{ color: 'var(--text-main)' }}>
                Evaluating aggregate query…
              </p>
            </div>
          ) : null}

          {result.kind === 'success' ? (
            <div className="space-y-4">
              <div className="surface-inset rounded-[14px] p-5">
                <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                  {result.data.label}
                </p>
                <div className="mt-2 flex items-baseline gap-2.5">
                  <span
                    className="text-[48px] font-bold leading-none tracking-[-0.03em] tabular-nums"
                    style={{ color: 'var(--text-main)' }}
                    data-testid="query-patient-count"
                  >
                    {result.data.patient_count === 0 ? (
                      '0'
                    ) : (
                      <AnimatedNumber value={result.data.patient_count} duration={0.8} />
                    )}
                  </span>
                  <span className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
                    {result.data.patient_count === 1 ? 'patient' : 'patients'}
                  </span>
                </div>
                {result.data.patient_count === 0 ? (
                  <p className="mt-2 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                    Exact zero returned by the API — no matching de-identified patients found.
                  </p>
                ) : null}
              </div>

              <div
                className="flex flex-col gap-1 text-[12px]"
                style={{ color: 'var(--text-subtle)' }}
              >
                <span className="font-mono break-all">GET {result.requestUrl}</span>
                <span>
                  Source:{' '}
                  {result.data.source === 'live_api'
                    ? 'Live FastAPI backend'
                    : 'Reference aggregate snapshot'}
                </span>
              </div>
            </div>
          ) : null}

          {result.kind === 'suppressed' ? (
            <div className="space-y-3" data-testid="query-suppressed-state">
              <SuppressedState message={result.message} />
              <p className="text-[12px]" style={{ color: 'var(--text-subtle)' }}>
                No count, range, chart bar, or threshold distance is transmitted to the browser for suppressed cells.
              </p>
            </div>
          ) : null}

          {result.kind === 'invalid' ? (
            <div
              className="flex items-start gap-3 rounded-[14px] border p-5"
              style={{
                background: 'var(--surface-inset)',
                borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
              }}
              role="alert"
            >
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: 'var(--warning)' }}
              />
              <div>
                <p className="text-[14.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  Invalid query input{result.status ? ` (HTTP ${result.status})` : ''}
                </p>
                <p className="mt-1 text-[13px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  {result.message}
                </p>
              </div>
            </div>
          ) : null}

          {result.kind === 'offline' ? (
            <div
              className="flex items-start gap-3 rounded-[14px] border p-5"
              style={{
                background: 'var(--surface-inset)',
                borderColor: 'var(--border-glass)',
              }}
              role="alert"
            >
              <WifiOff
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: 'var(--warning)' }}
              />
              <div>
                <p className="text-[14.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  Server offline
                </p>
                <p className="mt-1 text-[13px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  {result.message}
                </p>
              </div>
            </div>
          ) : null}
        </GlassCard>
      </div>
    </div>
  );
}
