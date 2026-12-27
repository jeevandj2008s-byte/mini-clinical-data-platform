'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Database,
  Filter,
  FlaskConical,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  DashboardDistributionResponse,
  NormalizationReportResponse,
  RejectionReportResponse,
  ResearchReportResponse,
} from '@/lib/types';
import { GlassCard, PageHeader, SuppressedState } from '@/components/GlassPrimitives';
import { CohortFunnel, RejectionsDonut, RulesBarChart } from '@/components/Charts';

export function OverviewView() {
  const [research, setResearch] = useState<ResearchReportResponse | null>(null);
  const [normalization, setNormalization] = useState<NormalizationReportResponse | null>(null);
  const [rejections, setRejections] = useState<RejectionReportResponse | null>(null);
  const [distribution, setDistribution] = useState<DashboardDistributionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadReports() {
      try {
        const [rRes, nRes, rejRes, dRes] = await Promise.all([
          fetch('/api/report/research', { cache: 'no-store' }),
          fetch('/api/report/normalization', { cache: 'no-store' }),
          fetch('/api/report/rejections', { cache: 'no-store' }),
          fetch('/api/dashboard/distribution', { cache: 'no-store' }),
        ]);
        if (!rRes.ok || !nRes.ok || !rejRes.ok) {
          throw new Error('One or more aggregate reports could not be loaded.');
        }
        const [rJson, nJson, rejJson, dJson] = await Promise.all([
          rRes.json() as Promise<ResearchReportResponse>,
          nRes.json() as Promise<NormalizationReportResponse>,
          rejRes.json() as Promise<RejectionReportResponse>,
          dRes.ok ? (dRes.json() as Promise<DashboardDistributionResponse>) : Promise.resolve(null),
        ]);
        if (active) {
          setError(null);
          setResearch(rJson);
          setNormalization(nJson);
          setRejections(rejJson);
          setDistribution(dJson);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to reach aggregate report API.');
        }
      }
    }
    loadReports();
    window.addEventListener('clinical-data-updated', loadReports);
    return () => {
      active = false;
      window.removeEventListener('clinical-data-updated', loadReports);
    };
  }, []);

  return (
    <div className="space-y-5">
      <PageHeader
        line1="Clinical"
        line2="Overview"
        kpis={[
          {
            icon: <Users className="h-5 w-5" strokeWidth={1.75} />,
            value: research?.final_count ?? null,
            loading: !research,
            suppressed: research ? research.final_suppressed : false,
            label: 'Research cohort patients',
            badge: research && !research.final_suppressed ? 'k ≥ 10' : undefined,
            badgeTone: 'accent',
          },
          {
            icon: <Database className="h-5 w-5" strokeWidth={1.75} />,
            value: normalization?.total_rows_affected ?? 0,
            loading: !normalization,
            label: 'Rows affected by normalization',
          },
          {
            icon: <ShieldAlert className="h-5 w-5" strokeWidth={1.75} />,
            value: rejections?.total_rows_rejected ?? 0,
            loading: !rejections,
            label: 'Rows rejected at ingestion',
          },
        ]}
        rightSlot={
          <Link
            href="/explore"
            className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full px-5 text-[14px] font-semibold transition-transform hover:scale-[1.02] active:scale-[0.98]"
            style={{
              background: 'var(--accent)',
              color: 'var(--accent-text)',
              boxShadow: '0 10px 24px -10px var(--accent)',
            }}
          >
            <FlaskConical className="h-4 w-4" strokeWidth={2} />
            Run a query
          </Link>
        }
      />

      {error ? (
        <GlassCard>
          <p className="text-[14px]" style={{ color: 'var(--warning)' }}>
            {error}
          </p>
        </GlassCard>
      ) : null}

      {/* Main bento grid echoing reference 01-overview-dark / 11-growth proportions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        {/* Left wide card: Normalization rules bar chart on rounded tracks */}
        <GlassCard data-reveal className="flex flex-col justify-between lg:col-span-7">
          <div>
            <div className="mb-3 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  Normalization rules
                </h2>
                <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                  <span
                    className="text-[36px] sm:text-[40px] font-bold leading-none tracking-[-0.03em] tabular-nums"
                    style={{ color: 'var(--text-main)' }}
                  >
                    {normalization ? normalization.total_rows_affected.toLocaleString() : '—'}
                  </span>
                  <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                    row updates across {normalization?.rules.length ?? 0} deterministic rules
                  </span>
                </div>
              </div>
              <Link
                href="/data-quality"
                aria-label="Inspect normalization rules table"
                className="glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                style={{ color: 'var(--text-main)' }}
              >
                <ArrowUpRight className="h-4 w-4" strokeWidth={1.8} />
              </Link>
            </div>

            {normalization ? (
              <RulesBarChart rules={normalization.rules} />
            ) : (
              <div className="h-[248px] animate-pulse rounded-[14px]" style={{ background: 'var(--surface-track)' }} />
            )}
          </div>
        </GlassCard>

        {/* Right card: Cohort funnel */}
        <GlassCard data-reveal className="flex flex-col justify-between lg:col-span-5">
          <div>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4" style={{ color: 'var(--accent)' }} strokeWidth={1.9} />
                <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  Research cohort funnel
                </h2>
              </div>
              <Link
                href="/research"
                aria-label="Open research cohort details"
                className="glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                style={{ color: 'var(--text-main)' }}
              >
                <ArrowUpRight className="h-4 w-4" strokeWidth={1.8} />
              </Link>
            </div>

            {research ? (
              <>
                {research.final_suppressed ? (
                  <div className="mb-4">
                    <SuppressedState
                      compact
                      message={research.suppression_message || 'Final cohort suppressed.'}
                    />
                  </div>
                ) : null}
                <CohortFunnel steps={research.steps} compact />
              </>
            ) : (
              <div className="space-y-4">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="h-7 animate-pulse rounded-[10px]"
                    style={{ background: 'var(--surface-track)' }}
                  />
                ))}
              </div>
            )}
          </div>

          <p className="mt-4 text-[12px]" style={{ color: 'var(--text-subtle)' }}>
            Server-side differencing protection hides any step whose difference from another visible step is 1–9 patients.
          </p>
        </GlassCard>

        {/* Row 2 left: Rejections donut */}
        <GlassCard data-reveal className="lg:col-span-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
                Ingestion rejections
              </h2>
              <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                Aggregate counts grouped by validation reason only — raw rows never leave the pipeline.
              </p>
            </div>
            <Link
              href="/data-quality"
              aria-label="Open rejection totals table"
              className="glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10"
              style={{ color: 'var(--text-main)' }}
            >
              <ArrowUpRight className="h-4 w-4" strokeWidth={1.8} />
            </Link>
          </div>
          {rejections ? (
            <RejectionsDonut
              items={rejections.by_reason}
              total={rejections.total_rows_rejected}
            />
          ) : (
            <div className="h-[260px] animate-pulse rounded-[14px]" style={{ background: 'var(--surface-track)' }} />
          )}
        </GlassCard>

        {/* Row 2 right: Privacy posture & quick navigation */}
        <GlassCard data-reveal className="flex flex-col justify-between lg:col-span-6">
          <div>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4" style={{ color: 'var(--accent)' }} strokeWidth={1.9} />
                <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
                  Privacy guarantees in effect
                </h2>
              </div>
              <Link
                href="/privacy"
                aria-label="Read privacy guarantees and known limits"
                className="glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                style={{ color: 'var(--text-main)' }}
              >
                <ArrowUpRight className="h-4 w-4" strokeWidth={1.8} />
              </Link>
            </div>

            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {[
                {
                  title: 'Aggregate-only responses',
                  detail: 'Endpoints return patient_count only — never identifiers, names, avatars, or individual dates.',
                },
                {
                  title: 'Threshold suppression (k = 10)',
                  detail: 'Counts from 1 to 9 return HTTP 403 on the server so suppressed numbers never reach the browser.',
                },
                {
                  title: 'Manual execution only',
                  detail: 'Queries execute only when you press Run. No live sliders, batch sweeps, or stored query history.',
                },
                {
                  title: 'Source mode',
                  detail:
                    research?.source === 'live_api'
                      ? 'Connected to live FastAPI backend via CLINICAL_API_BASE_URL.'
                      : 'Standalone aggregate reference snapshot. Set CLINICAL_API_BASE_URL to proxy your local FastAPI service.',
                },
              ].map((row) => (
                <div
                  key={row.title}
                  className="py-3 first:pt-0 last:pb-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <p className="text-[13.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                    {row.title}
                  </p>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    {row.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <Link
              href="/explore"
              className="surface-inset inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold transition-colors hover:bg-white/10"
              style={{ color: 'var(--text-main)' }}
            >
              Open Query Explorer
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              href="/privacy"
              className="surface-inset inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-medium transition-colors hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
            >
              Read known limitations
            </Link>
          </div>
        </GlassCard>

        {/* Row 3: Live Diagnosis & Generic Drug Distributions (k >= 10) */}
        <GlassCard data-reveal className="lg:col-span-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
                Top diagnoses (k ≥ 10)
              </h2>
              <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                Aggregate distinct patient counts from clean_conditions.
              </p>
            </div>
            <Link
              href="/explore"
              aria-label="Query diagnoses in Explorer"
              className="glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10"
              style={{ color: 'var(--text-main)' }}
            >
              <ArrowUpRight className="h-4 w-4" strokeWidth={1.8} />
            </Link>
          </div>
          {distribution ? (
            distribution.diagnoses.length === 0 ? (
              <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                No diagnosis cohorts meeting the minimum k = 10 threshold are available.
              </p>
            ) : (
              <div className="space-y-2.5">
                {distribution.diagnoses.slice(0, 5).map((item) => {
                  const maxCnt = distribution.diagnoses[0]?.patient_count || 1;
                  const pct = Math.max(8, Math.round((item.patient_count / maxCnt) * 100));
                  return (
                    <div key={item.code} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[12.5px]">
                        <span className="truncate font-medium" style={{ color: 'var(--text-main)' }}>
                          {item.description}{' '}
                          <span className="font-mono text-[11px]" style={{ color: 'var(--text-subtle)' }}>
                            ({item.code})
                          </span>
                        </span>
                        <span className="shrink-0 font-mono font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                          {item.patient_count.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface-track)' }}>
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--accent)' }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="h-[180px] animate-pulse rounded-[14px]" style={{ background: 'var(--surface-track)' }} />
          )}
        </GlassCard>

        <GlassCard data-reveal className="lg:col-span-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
                Top generic medications (k ≥ 10)
              </h2>
              <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                Normalized generic drug exposures from clean_medications.
              </p>
            </div>
            <Link
              href="/data-quality"
              aria-label="Upload CSVs or inspect normalization"
              className="glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10"
              style={{ color: 'var(--text-main)' }}
            >
              <ArrowUpRight className="h-4 w-4" strokeWidth={1.8} />
            </Link>
          </div>
          {distribution ? (
            distribution.drugs.length === 0 ? (
              <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                No medication cohorts meeting the minimum k = 10 threshold are available.
              </p>
            ) : (
              <div className="space-y-2.5">
                {distribution.drugs.slice(0, 5).map((item) => {
                  const maxCnt = distribution.drugs[0]?.patient_count || 1;
                  const pct = Math.max(8, Math.round((item.patient_count / maxCnt) * 100));
                  return (
                    <div key={item.generic_name} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[12.5px]">
                        <span className="truncate font-mono font-medium" style={{ color: 'var(--text-main)' }}>
                          {item.generic_name}
                        </span>
                        <span className="shrink-0 font-mono font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                          {item.patient_count.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface-track)' }}>
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--accent)' }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="h-[180px] animate-pulse rounded-[14px]" style={{ background: 'var(--surface-track)' }} />
          )}
        </GlassCard>
      </div>
    </div>
  );
}
