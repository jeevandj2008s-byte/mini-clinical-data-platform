'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { Lock } from 'lucide-react';
import type {
  CohortFunnelStep,
  NormalizationRuleItem,
  RejectionItem,
} from '@/lib/types';

const SERIES_VARS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];

/**
 * Stepped glass cohort funnel.
 * Suppressed steps NEVER render a bar, proportional width, count, or "<10 by X" hint.
 */
export function CohortFunnel({
  steps,
  compact = false,
}: {
  steps: CohortFunnelStep[];
  compact?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  const maxCount = useMemo(() => {
    const visible = steps
      .filter((s) => !s.suppressed && typeof s.patient_count === 'number')
      .map((s) => s.patient_count as number);
    return Math.max(1, ...visible);
  }, [steps]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const bars = root.querySelectorAll('.funnel-bar-fill');
    if (prefersReduced) {
      gsap.set(bars, { scaleX: 1 });
      return;
    }
    const tween = gsap.fromTo(
      bars,
      { scaleX: 0, transformOrigin: 'left center' },
      {
        scaleX: 1,
        duration: 0.9,
        stagger: 0.08,
        ease: 'power3.out',
      },
    );
    return () => {
      tween.kill();
    };
  }, [steps]);

  return (
    <div ref={rootRef} className={compact ? 'space-y-3' : 'space-y-4'}>
      {steps.map((step, index) => {
        const isLast = index === steps.length - 1;
        const pct =
          !step.suppressed && step.patient_count !== null
            ? Math.max(4, (step.patient_count / maxCount) * 100)
            : 0;
        const barColor = isLast ? 'var(--accent)' : SERIES_VARS[index % 3];

        return (
          <div key={step.id} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="shrink-0 font-mono text-[11px] font-medium tabular-nums"
                  style={{ color: 'var(--text-subtle)' }}
                >
                  0{step.order}
                </span>
                <span
                  className="truncate text-[13.5px] font-semibold"
                  style={{ color: 'var(--text-main)' }}
                >
                  {step.title}
                </span>
              </div>

              {step.suppressed || step.patient_count === null ? (
                <span
                  className="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-semibold"
                  style={{ color: 'var(--warning)' }}
                >
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.9} />
                  Hidden
                </span>
              ) : (
                <span
                  className="shrink-0 font-mono text-[14px] font-semibold tabular-nums"
                  style={{ color: isLast ? 'var(--accent)' : 'var(--text-main)' }}
                >
                  {step.patient_count.toLocaleString()}
                </span>
              )}
            </div>

            {step.suppressed || step.patient_count === null ? (
              <div
                className="flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[12px]"
                style={{
                  background: 'var(--warning-soft)',
                  borderColor: 'color-mix(in srgb, var(--warning) 28%, transparent)',
                  color: 'var(--text-main)',
                }}
              >
                <Lock className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warning)' }} />
                <span>{step.suppression_reason || 'Suppressed to protect patient privacy.'}</span>
              </div>
            ) : (
              <div
                className={compact ? 'h-5 overflow-hidden rounded-[9px]' : 'h-7 overflow-hidden rounded-[11px]'}
                style={{ background: 'var(--surface-track)' }}
              >
                <div
                  className="funnel-bar-fill h-full rounded-[inherit]"
                  style={{
                    width: `${pct}%`,
                    background: isLast
                      ? 'var(--accent)'
                      : `color-mix(in srgb, ${barColor} 78%, transparent)`,
                  }}
                />
              </div>
            )}

            {!compact ? (
              <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                {step.description}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Hand-written SVG bar chart on rounded vertical tracks (matching reference 11-growth).
 * Displays rows affected by normalization rules (explicitly rows, NOT patients).
 */
export function RulesBarChart({ rules }: { rules: NormalizationRuleItem[] }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hovered, setHovered] = useState<NormalizationRuleItem | null>(null);

  const maxRows = useMemo(
    () => Math.max(1, ...rules.map((r) => r.rows_affected)),
    [rules],
  );

  // Nice rounded upper axis ceiling
  const yCeiling = useMemo(() => {
    const step = maxRows > 10000 ? 5000 : maxRows > 2000 ? 2000 : 500;
    return Math.ceil(maxRows / step) * step;
  }, [maxRows]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const rects = svg.querySelectorAll('.rule-bar-grow');
    if (prefersReduced) {
      gsap.set(rects, { scaleY: 1 });
      return;
    }
    const tween = gsap.fromTo(
      rects,
      { scaleY: 0, transformOrigin: 'bottom center' },
      {
        scaleY: 1,
        duration: 0.9,
        stagger: 0.08,
        ease: 'power3.out',
      },
    );
    return () => {
      tween.kill();
    };
  }, [rules]);

  const viewW = 620;
  const viewH = 248;
  const padLeft = 48;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 38;
  const plotW = viewW - padLeft - padRight;
  const plotH = viewH - padTop - padBottom;
  const slotW = rules.length > 0 ? plotW / rules.length : plotW;
  const barW = Math.min(68, slotW * 0.68);

  const ticks = [0, 0.5, 1];

  return (
    <div className="relative">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
          Rows affected per normalization rule (counts CSV rows, not patients)
        </span>
        {hovered ? (
          <span
            className="font-mono text-[12px] font-semibold tabular-nums"
            style={{ color: 'var(--accent)' }}
          >
            {hovered.rule_id} · {hovered.rows_affected.toLocaleString()} rows
          </span>
        ) : (
          <span
            className="text-[12px]"
            style={{ color: 'var(--text-subtle)' }}
          >
            Hover a bar for rule detail
          </span>
        )}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${viewW} ${viewH}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label="Normalization rules rows affected bar chart"
      >
        {ticks.map((t) => {
          const y = padTop + plotH - t * plotH;
          const val = Math.round(t * yCeiling);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                x2={viewW - padRight}
                y1={y}
                y2={y}
                stroke="var(--border-subtle)"
                strokeDasharray={t === 0 ? undefined : '3 4'}
                strokeWidth="1"
              />
              <text
                x={padLeft - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--text-subtle)"
                className="tabular-nums"
              >
                {val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : val}
              </text>
            </g>
          );
        })}

        {rules.map((rule, idx) => {
          const cx = padLeft + slotW * idx + slotW / 2;
          const x = cx - barW / 2;
          const fillH = Math.max(8, (rule.rows_affected / yCeiling) * plotH);
          const fillY = padTop + plotH - fillH;
          const isHovered = hovered?.rule_id === rule.rule_id;
          const color = idx === rules.length - 1 ? 'var(--accent)' : SERIES_VARS[idx % SERIES_VARS.length];

          return (
            <g
              key={rule.rule_id}
              onMouseEnter={() => setHovered(rule)}
              onMouseLeave={() => setHovered(null)}
              className="cursor-pointer"
            >
              <rect
                x={x}
                y={padTop}
                width={barW}
                height={plotH}
                rx={12}
                fill="var(--surface-track)"
              />
              <rect
                className="rule-bar-grow"
                x={x}
                y={fillY}
                width={barW}
                height={fillH}
                rx={12}
                fill={color}
                opacity={hovered && !isHovered ? 0.55 : 0.94}
                style={{
                  transformBox: 'fill-box',
                  transformOrigin: 'center bottom',
                  transition: 'opacity 160ms ease',
                }}
              />
              <text
                x={cx}
                y={Math.max(padTop + 14, fillY - 7)}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight={600}
                fill={isHovered ? 'var(--text-main)' : 'var(--text-subtle)'}
                className="tabular-nums"
              >
                {rule.rows_affected.toLocaleString()}
              </text>
              <text
                x={cx}
                y={viewH - 17}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight={isHovered ? 700 : 600}
                fill={isHovered ? 'var(--text-main)' : 'var(--text-muted)'}
              >
                {rule.rule_id}
              </text>
              <text
                x={cx}
                y={viewH - 3}
                textAnchor="middle"
                fontSize="10"
                fill="var(--text-subtle)"
              >
                {rule.table}
              </text>
            </g>
          );
        })}
      </svg>

      {hovered ? (
        <div
          className="surface-inset mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] px-3.5 py-2.5 text-[12.5px]"
        >
          <div>
            <span className="font-semibold" style={{ color: 'var(--text-main)' }}>
              {hovered.rule_name}
            </span>
            <span className="mx-2" style={{ color: 'var(--text-subtle)' }}>
              ·
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              Table: {hovered.table}
            </span>
          </div>
          <span
            className="font-mono font-semibold tabular-nums"
            style={{ color: 'var(--text-main)' }}
          >
            {hovered.rows_affected.toLocaleString()} rows
          </span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Hand-written SVG donut chart matching reference 11-growth ("Lead sources").
 * Shows rejection totals by reason/file only — never rejected rows.
 */
export function RejectionsDonut({
  items,
  total,
}: {
  items: RejectionItem[];
  total: number;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const size = 186;
  const strokeWidth = 22;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    const safeTotal = Math.max(1, total);
    const gap = items.length > 1 ? 3.5 : 0;
    return items.slice(0, 6).reduce<
      Array<
        RejectionItem & {
          color: string;
          fraction: number;
          pct: number;
          arcLen: number;
          startOffset: number;
          nextOffset: number;
        }
      >
    >((acc, item, idx) => {
      const fraction = item.rows_rejected / safeTotal;
      const startOffset = acc.length > 0 ? acc[acc.length - 1].nextOffset : 0;
      const arcLen = Math.max(2, fraction * circumference - gap);
      const nextOffset = startOffset + fraction * circumference;
      acc.push({
        ...item,
        color: SERIES_VARS[idx % SERIES_VARS.length],
        fraction,
        pct: Math.round(fraction * 100),
        arcLen,
        startOffset,
        nextOffset,
      });
      return acc;
    }, []);
  }, [items, total, circumference]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const circles = svg.querySelectorAll('.donut-segment');
    if (prefersReduced) return;

    const tween = gsap.fromTo(
      circles,
      { strokeDashoffset: circumference },
      {
        strokeDashoffset: (i: number) => -segments[i].startOffset,
        duration: 0.9,
        stagger: 0.05,
        ease: 'power3.out',
      },
    );
    return () => {
      tween.kill();
    };
  }, [segments, circumference]);

  const activeSeg = hoveredIdx !== null ? segments[hoveredIdx] : null;

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="relative flex items-center justify-center">
        <svg
          ref={svgRef}
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          role="img"
          aria-label="Rejected rows breakdown donut chart"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--surface-track)"
            strokeWidth={strokeWidth}
          />
          {segments.map((seg, idx) => (
            <circle
              key={`${seg.file}-${seg.reason}`}
              className="donut-segment cursor-pointer"
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={hoveredIdx === idx ? strokeWidth + 3 : strokeWidth}
              strokeDasharray={`${seg.arcLen} ${circumference}`}
              strokeDashoffset={-seg.startOffset}
              strokeLinecap="butt"
              opacity={hoveredIdx !== null && hoveredIdx !== idx ? 0.45 : 1}
              style={{ transition: 'stroke-width 160ms ease, opacity 160ms ease' }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
            />
          ))}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span
            className="text-[28px] font-bold leading-none tabular-nums"
            style={{ color: 'var(--text-main)' }}
          >
            {(activeSeg ? activeSeg.rows_rejected : total).toLocaleString()}
          </span>
          <span
            className="mt-1 max-w-[100px] truncate text-[11.5px]"
            style={{ color: 'var(--text-muted)' }}
          >
            {activeSeg ? `${activeSeg.pct}% of rejects` : 'rows rejected'}
          </span>
        </div>
      </div>

      <div className="grid w-full grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
        {segments.map((seg, idx) => (
          <button
            key={`${seg.file}-${seg.reason}-legend`}
            type="button"
            onMouseEnter={() => setHoveredIdx(idx)}
            onMouseLeave={() => setHoveredIdx(null)}
            onFocus={() => setHoveredIdx(idx)}
            onBlur={() => setHoveredIdx(null)}
            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: seg.color }}
                aria-hidden="true"
              />
              <span
                className="truncate text-[12px]"
                style={{ color: 'var(--text-main)' }}
                title={`${seg.reason} (${seg.file})`}
              >
                {seg.reason}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2 font-mono text-[12px] tabular-nums">
              <span className="font-semibold" style={{ color: 'var(--text-main)' }}>
                {seg.rows_rejected}
              </span>
              <span style={{ color: 'var(--text-subtle)' }}>{seg.pct}%</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
