'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Database, ShieldAlert, Table2 } from 'lucide-react';
import type {
  NormalizationReportResponse,
  RejectionReportResponse,
} from '@/lib/types';
import { GlassCard, PageHeader } from '@/components/GlassPrimitives';
import { CsvImportPanel } from '@/components/CsvImportPanel';

export function DataQualityView() {
  const [normalization, setNormalization] = useState<NormalizationReportResponse | null>(null);
  const [rejections, setRejections] = useState<RejectionReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    try {
      const [nRes, rRes] = await Promise.all([
        fetch('/api/report/normalization', { cache: 'no-store' }),
        fetch('/api/report/rejections', { cache: 'no-store' }),
      ]);
      if (!nRes.ok || !rRes.ok) {
        throw new Error('Could not load data quality reports from backend.');
      }
      const [nData, rData] = await Promise.all([
        nRes.json() as Promise<NormalizationReportResponse>,
        rRes.json() as Promise<RejectionReportResponse>,
      ]);
      setError(null);
      setNormalization(nData);
      setRejections(rData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach reporting endpoints.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch('/api/report/normalization', { cache: 'no-store' }),
      fetch('/api/report/rejections', { cache: 'no-store' }),
    ])
      .then(async ([nRes, rRes]) => {
        if (!nRes.ok || !rRes.ok) {
          throw new Error('Could not load data quality reports from backend.');
        }
        return Promise.all([
          nRes.json() as Promise<NormalizationReportResponse>,
          rRes.json() as Promise<RejectionReportResponse>,
        ]);
      })
      .then(([nData, rData]) => {
        if (active) {
          setError(null);
          setNormalization(nData);
          setRejections(rData);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to reach reporting endpoints.');
        }
      });

    const onRefresh = () => {
      void loadReports();
    };
    window.addEventListener('clinical-data-updated', onRefresh);
    return () => {
      active = false;
      window.removeEventListener('clinical-data-updated', onRefresh);
    };
  }, [loadReports]);

  return (
    <div className="space-y-5">
      <PageHeader
        line1="Data"
        line2="Quality"
        kpis={[
          {
            icon: <Table2 className="h-5 w-5" strokeWidth={1.75} />,
            value: normalization?.rules.length ?? 0,
            loading: !normalization && !error,
            label: 'Normalization rules',
          },
          {
            icon: <Database className="h-5 w-5" strokeWidth={1.75} />,
            value: normalization?.total_rows_affected ?? 0,
            loading: !normalization && !error,
            label: 'Rows affected (not patients)',
          },
          {
            icon: <ShieldAlert className="h-5 w-5" strokeWidth={1.75} />,
            value: rejections?.total_rows_rejected ?? 0,
            loading: !rejections && !error,
            label: 'Rejected rows (totals only)',
          },
        ]}
      />

      <CsvImportPanel onImportComplete={loadReports} />

      {error ? (
        <GlassCard>
          <p className="text-[14px]" style={{ color: 'var(--warning)' }}>
            {error}
          </p>
        </GlassCard>
      ) : null}

      {/* Normalization rules table */}
      <GlassCard data-reveal className="overflow-hidden p-0">
        <div
          className="border-b px-5 py-4 sm:px-6"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
            Normalization rules
          </h2>
          <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
            {normalization?.note ||
              'Row counts reflect records normalized per rule — these count CSV rows, not distinct patients.'}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-[13.5px]">
            <thead>
              <tr
                className="border-b text-[12px] font-semibold"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-subtle)' }}
              >
                <th className="px-5 py-3 sm:px-6">Rule</th>
                <th className="px-4 py-3">Table</th>
                <th className="px-4 py-3">Transformation</th>
                <th className="px-5 py-3 text-right sm:px-6">Rows affected</th>
              </tr>
            </thead>
            <tbody>
              {(normalization?.rules ?? []).map((rule) => (
                <tr
                  key={rule.rule_id}
                  className="border-b last:border-b-0 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <td className="px-5 py-3.5 sm:px-6">
                    <span
                      className="font-mono text-[12.5px] font-semibold"
                      style={{ color: 'var(--accent)' }}
                    >
                      {rule.rule_id}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                    {rule.table}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="font-semibold" style={{ color: 'var(--text-main)' }}>
                      {rule.rule_name}
                    </div>
                    <div className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                      {rule.description}
                    </div>
                  </td>
                  <td
                    className="px-5 py-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap sm:px-6"
                    style={{ color: 'var(--text-main)' }}
                  >
                    {rule.rows_affected.toLocaleString()}{' '}
                    <span className="text-[11.5px] font-normal" style={{ color: 'var(--text-subtle)' }}>
                      rows
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Rejection totals by file and reason */}
      <GlassCard data-reveal className="overflow-hidden p-0">
        <div
          className="border-b px-5 py-4 sm:px-6"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
            Rejection totals by file and reason
          </h2>
          <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
            {rejections?.note ||
              'Aggregate totals only. Individual rejected CSV rows are never returned by the API or shown in the UI.'}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] border-collapse text-left text-[13.5px]">
            <thead>
              <tr
                className="border-b text-[12px] font-semibold"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-subtle)' }}
              >
                <th className="px-5 py-3 sm:px-6">Source file</th>
                <th className="px-4 py-3">Rejection reason</th>
                <th className="px-5 py-3 text-right sm:px-6">Rows rejected</th>
              </tr>
            </thead>
            <tbody>
              {(rejections?.by_reason ?? []).length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-5 py-5 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                    {rejections ? 'No rejected rows recorded in this dataset.' : 'Loading rejection summary…'}
                  </td>
                </tr>
              ) : (
                (rejections?.by_reason ?? []).map((item) => (
                  <tr
                    key={`${item.file}-${item.reason}`}
                    className="border-b last:border-b-0 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <td
                      className="px-5 py-3.5 font-mono text-[12.5px] whitespace-nowrap sm:px-6"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {item.file}
                    </td>
                    <td className="px-4 py-3.5 font-medium" style={{ color: 'var(--text-main)' }}>
                      {item.reason}
                    </td>
                    <td
                      className="px-5 py-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap sm:px-6"
                      style={{ color: 'var(--warning)' }}
                    >
                      {item.rows_rejected.toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>
  );
}
