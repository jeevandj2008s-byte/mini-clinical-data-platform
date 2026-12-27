'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Filter, Lock, ShieldCheck, Users } from 'lucide-react';
import type { ResearchReportResponse } from '@/lib/types';
import {
  AnimatedNumber,
  GlassCard,
  PageHeader,
  SuppressedState,
} from '@/components/GlassPrimitives';
import { CohortFunnel } from '@/components/Charts';

export function ResearchView() {
  const [report, setReport] = useState<ResearchReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadResearch = () => {
      fetch('/api/report/research', { cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) throw new Error('Unable to load research cohort report.');
          return res.json() as Promise<ResearchReportResponse>;
        })
        .then((json) => {
          if (active) {
            setError(null);
            setReport(json);
          }
        })
        .catch((err) => {
          if (active) setError(err instanceof Error ? err.message : 'Request failed.');
        });
    };
    loadResearch();
    window.addEventListener('clinical-data-updated', loadResearch);
    return () => {
      active = false;
      window.removeEventListener('clinical-data-updated', loadResearch);
    };
  }, []);

  const visibleCount = report?.steps.filter((s) => !s.suppressed).length ?? 0;
  const hiddenCount = report?.steps.filter((s) => s.suppressed).length ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        line1="Research"
        line2="Cohort"
        kpis={[
          {
            icon: <Users className="h-5 w-5" strokeWidth={1.75} />,
            value: report?.final_count ?? null,
            loading: !report,
            suppressed: report?.final_suppressed ?? false,
            label: 'Matching cohort patients',
            badge: report && !report.final_suppressed ? 'k ≥ 10' : undefined,
            badgeTone: 'accent',
          },
          {
            icon: <Filter className="h-5 w-5" strokeWidth={1.75} />,
            value: visibleCount,
            loading: !report,
            label: 'Funnel steps shown',
          },
          {
            icon: <Lock className="h-5 w-5" strokeWidth={1.75} />,
            value: hiddenCount,
            loading: !report,
            label: 'Steps hidden for privacy',
          },
        ]}
        rightSlot={
          <Link
            href="/explore"
            className="surface-inset inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full px-5 text-[13.5px] font-semibold transition-colors hover:bg-white/10"
            style={{ color: 'var(--text-main)' }}
          >
            Test criteria in Explore
            <ArrowUpRight className="h-4 w-4" />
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        <GlassCard data-reveal className="flex flex-col justify-between lg:col-span-5">
          <div>
            <p className="text-[12px] font-semibold tracking-[0.06em]" style={{ color: 'var(--accent)' }}>
              RESEARCH QUESTION
            </p>
            <h2
              className="mt-2.5 text-[21px] font-semibold leading-[1.35] text-balance"
              style={{ color: 'var(--text-main)' }}
            >
              {report?.question ?? 'Loading research definition…'}
            </h2>
            <p
              className="mt-3 text-[14px] leading-relaxed"
              style={{ color: 'var(--text-muted)' }}
            >
              {report?.summary}
            </p>
          </div>

          <div
            className="surface-inset mt-6 rounded-[16px] p-5"
          >
            <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Final aggregate cohort count
            </p>
            {report?.final_suppressed ? (
              <div className="mt-3">
                <SuppressedState
                  compact
                  message={report.suppression_message || 'Cohort suppressed below threshold.'}
                />
              </div>
            ) : report?.final_count !== null && report ? (
              <div className="mt-1.5 flex items-baseline gap-2.5">
                <span
                  className="text-[48px] font-bold leading-none tracking-[-0.03em]"
                  style={{ color: 'var(--accent)' }}
                >
                  <AnimatedNumber value={report.final_count} duration={1.1} />
                </span>
                <span className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
                  de-identified patients
                </span>
              </div>
            ) : (
              <div className="mt-2 h-12 w-28 animate-pulse rounded-lg" style={{ background: 'var(--surface-track)' }} />
            )}

            <div
              className="mt-4 flex items-center gap-2 border-t pt-3 text-[12px]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-subtle)' }}
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span>Minimum release threshold: k = {report?.threshold ?? 10} patients</span>
            </div>
          </div>
        </GlassCard>

        <GlassCard data-reveal className="lg:col-span-7">
          <div className="mb-5 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
                Cohort narrowing funnel
              </h2>
              <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                Each step is evaluated server-side. Any cell under 10 — or within 1–9 patients of another visible step — is suppressed before transmission.
              </p>
            </div>
          </div>

          {report ? (
            <CohortFunnel steps={report.steps} />
          ) : (
            <div className="space-y-5">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-14 animate-pulse rounded-[12px]"
                  style={{ background: 'var(--surface-track)' }}
                />
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
