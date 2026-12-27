'use client';

import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { Lock } from 'lucide-react';
import { cn } from '@/lib/utils';

export function GlassCard({
  children,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('glass rounded-[18px] p-5', className)} {...props}>
      {children}
    </div>
  );
}

export interface KpiTileProps {
  icon: React.ReactNode;
  value: number | null;
  label: string;
  suppressed?: boolean;
  loading?: boolean;
  badge?: string;
  badgeTone?: 'accent' | 'warning' | 'neutral';
  suffix?: string;
}

export function AnimatedNumber({
  value,
  duration = 1.0,
  className,
}: {
  value: number;
  duration?: number;
  className?: string;
}) {
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const prevRef = useRef<number>(0);

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      el.textContent = value.toLocaleString();
      prevRef.current = value;
      return;
    }

    const startVal = prevRef.current;
    const counter = { val: startVal };
    const tween = gsap.to(counter, {
      val: value,
      duration,
      ease: 'power3.out',
      onUpdate: () => {
        if (spanRef.current) {
          spanRef.current.textContent = Math.round(counter.val).toLocaleString();
        }
      },
      onComplete: () => {
        if (spanRef.current) {
          spanRef.current.textContent = value.toLocaleString();
        }
      },
    });
    prevRef.current = value;
    return () => {
      tween.kill();
    };
  }, [value, duration]);

  return (
    <span ref={spanRef} className={cn('tabular-nums', className)}>
      {value.toLocaleString()}
    </span>
  );
}

export function KpiTile({
  icon,
  value,
  label,
  suppressed = false,
  loading = false,
  badge,
  badgeTone = 'neutral',
  suffix,
}: KpiTileProps) {
  return (
    <div className="kpi-item flex items-center gap-3.5 min-w-0">
      <div
        className="glass flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px]"
        style={{ color: 'var(--text-main)' }}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {loading ? (
            <span
              className="inline-block h-6 w-14 animate-pulse rounded-md"
              style={{ background: 'var(--surface-track)' }}
              aria-label="Loading metric"
            />
          ) : suppressed || value === null ? (
            <span
              className="inline-flex items-center gap-1.5 text-[18px] font-semibold leading-tight"
              style={{ color: 'var(--warning)' }}
              aria-label="Suppressed for privacy"
            >
              <Lock className="h-4 w-4 shrink-0" strokeWidth={1.9} />
              Suppressed
            </span>
          ) : (
            <span
              className="text-[22px] font-bold leading-none tracking-[-0.02em] tabular-nums"
              style={{ color: 'var(--text-main)' }}
            >
              <AnimatedNumber value={value} duration={1.1} />
              {suffix ? (
                <span className="ml-1 text-[13px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  {suffix}
                </span>
              ) : null}
            </span>
          )}
          {badge && !suppressed && !loading ? (
            <span
              className="whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{
                background:
                  badgeTone === 'accent'
                    ? 'var(--accent-soft)'
                    : badgeTone === 'warning'
                      ? 'var(--warning-soft)'
                      : 'var(--surface-inset)',
                color:
                  badgeTone === 'accent'
                    ? 'var(--accent)'
                    : badgeTone === 'warning'
                      ? 'var(--warning)'
                      : 'var(--text-muted)',
              }}
            >
              {badge}
            </span>
          ) : null}
        </div>
        <p
          className="mt-1 truncate text-[12px] leading-tight"
          style={{ color: 'var(--text-muted)' }}
        >
          {label}
        </p>
      </div>
    </div>
  );
}

export function PageHeader({
  line1,
  line2,
  kpis,
  rightSlot,
}: {
  line1: string;
  line2: string;
  kpis?: KpiTileProps[];
  rightSlot?: React.ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:gap-10">
        <h1
          className="shrink-0 text-[34px] sm:text-[40px] font-semibold leading-[1.02] tracking-[-0.025em]"
          style={{ color: 'var(--text-main)' }}
        >
          <span className="block overflow-hidden pb-0.5">
            <span className="title-line block">{line1}</span>
          </span>
          <span className="block overflow-hidden pb-0.5">
            <span className="title-line block">{line2}</span>
          </span>
        </h1>
        {kpis && kpis.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-7 gap-y-4">
            {kpis.map((kpi) => (
              <KpiTile key={kpi.label} {...kpi} />
            ))}
          </div>
        ) : null}
      </div>
      {rightSlot ? <div className="flex shrink-0 items-center gap-2.5">{rightSlot}</div> : null}
    </header>
  );
}

/**
 * Privacy suppression display — strictly never renders any number, range, bar, or "<10 by X" hint.
 */
export function SuppressedState({
  message,
  compact = false,
}: {
  message: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-3.5 rounded-[14px] border',
        compact ? 'px-3.5 py-2.5' : 'p-5',
      )}
      style={{
        background: 'var(--warning-soft)',
        borderColor: 'color-mix(in srgb, var(--warning) 30%, transparent)',
      }}
      role="status"
      aria-live="polite"
    >
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full',
          compact ? 'h-8 w-8' : 'h-10 w-10',
        )}
        style={{
          background: 'color-mix(in srgb, var(--warning) 18%, transparent)',
          color: 'var(--warning)',
        }}
      >
        <Lock className={compact ? 'h-4 w-4' : 'h-5 w-5'} strokeWidth={1.85} />
      </div>
      <div className="min-w-0">
        <p
          className={cn('font-semibold', compact ? 'text-[13px]' : 'text-[15px]')}
          style={{ color: 'var(--warning)' }}
        >
          Suppressed for privacy
        </p>
        <p
          className={cn('mt-0.5 leading-relaxed', compact ? 'text-[12px]' : 'text-[13.5px]')}
          style={{ color: 'var(--text-main)' }}
        >
          {message}
        </p>
      </div>
    </div>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [thumbStyle, setThumbStyle] = useState<{ left: number; width: number }>({
    left: 4,
    width: 80,
  });

  useEffect(() => {
    const idx = options.findIndex((o) => o.value === value);
    const btn = buttonRefs.current[idx];
    const container = containerRef.current;
    if (!btn || !container) return;
    const cRect = container.getBoundingClientRect();
    const bRect = btn.getBoundingClientRect();
    setThumbStyle({
      left: bRect.left - cRect.left,
      width: bRect.width,
    });
  }, [value, options]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className="glass relative inline-flex items-center rounded-full p-1"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1 bottom-1 rounded-full transition-all duration-300"
        style={{
          left: thumbStyle.left,
          width: thumbStyle.width,
          background: 'var(--accent)',
          transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      />
      {options.map((option, idx) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className="relative z-10 whitespace-nowrap rounded-full px-4 py-1.5 text-[13.5px] font-semibold transition-colors cursor-pointer"
            style={{
              color: active ? 'var(--accent-text)' : 'var(--text-main)',
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
