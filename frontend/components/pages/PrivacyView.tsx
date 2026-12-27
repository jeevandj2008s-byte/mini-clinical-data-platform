'use client';

import React from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { GlassCard, PageHeader } from '@/components/GlassPrimitives';

export function PrivacyView() {
  return (
    <div className="space-y-5">
      <PageHeader
        line1="Privacy"
        line2="& Limits"
        kpis={[
          {
            icon: <Lock className="h-5 w-5" strokeWidth={1.75} />,
            value: 10,
            label: 'Minimum cell size (k)',
          },
          {
            icon: <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />,
            value: 403,
            label: 'HTTP status on suppression',
          },
          {
            icon: <CalendarClock className="h-5 w-5" strokeWidth={1.75} />,
            value: 0,
            label: 'Patient rows returned by API',
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        <GlassCard data-reveal className="lg:col-span-7">
          <h2 className="mb-4 text-[16px] font-semibold" style={{ color: 'var(--text-main)' }}>
            De-identification & aggregation safeguards
          </h2>
          <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {[
              {
                step: '01',
                title: 'Identifier removal at ingestion',
                body: 'Direct identifiers (names, contact details, addresses, and national IDs) are stripped during normalization before writing to SQLite. The web layer never requests or stores patient-level records.',
              },
              {
                step: '02',
                title: 'Per-patient date shifting',
                body: 'Running the pipeline with --shift-dates applies a deterministic offset per pseudonymous patient key, preserving relative clinical intervals while masking original calendar dates.',
              },
              {
                step: '03',
                title: 'Server-side threshold suppression (k = 10)',
                body: 'Aggregate queries that match fewer than 10 distinct patients return HTTP 403 with a privacy suppression message. Hidden numbers are never sent to the browser and never rendered as charts, ranges, or progress bars.',
              },
              {
                step: '04',
                title: 'Funnel secondary differencing check',
                body: 'In the research cohort funnel, any step whose difference from another visible step falls between 1 and 9 patients is also masked on the server so simple subtraction cannot reveal a small subgroup.',
              },
              {
                step: '05',
                title: 'No automatic sweeps or query logs',
                body: 'Explore executes only on explicit user click. There are no live sliders, batch comparisons, or saved query histories. localStorage persists only your light/dark theme preference.',
              },
            ].map((item) => (
              <div
                key={item.step}
                className="flex gap-4 py-4 first:pt-0 last:pb-0"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span
                  className="mt-0.5 shrink-0 font-mono text-[12px] font-semibold tabular-nums"
                  style={{ color: 'var(--accent)' }}
                >
                  {item.step}
                </span>
                <div>
                  <h3 className="text-[14.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                    {item.title}
                  </h3>
                  <p className="mt-1 text-[13.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    {item.body}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <GlassCard
            data-reveal
            className="border"
            style={{
              borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
            }}
          >
            <div className="flex items-start gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                style={{
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                }}
              >
                <AlertTriangle className="h-5 w-5" strokeWidth={1.85} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold" style={{ color: 'var(--warning)' }}>
                  Known limitation: multi-query differencing
                </h2>
                <p
                  className="mt-2 text-[13.5px] leading-relaxed"
                  style={{ color: 'var(--text-main)' }}
                >
                  Cell suppression at k = 10 without calibrated statistical noise (such as differential privacy) does not prevent repeated overlapping queries from isolating small cohorts via subtraction.
                </p>
                <p
                  className="mt-2 text-[13px] leading-relaxed"
                  style={{ color: 'var(--text-muted)' }}
                >
                  For example, querying two lab thresholds separated by a tiny margin (such as HbA1c &gt; 6.4 and HbA1c &gt; 6.5) can reveal a subgroup smaller than 10 even when both counts exceed 10. This dashboard reduces casual exposure by requiring explicit Run clicks and avoiding history or sliders, but true mathematical protection requires query auditing or differential privacy on the API.
                </p>
              </div>
            </div>
          </GlassCard>
        </div>
      </div>
    </div>
  );
}
