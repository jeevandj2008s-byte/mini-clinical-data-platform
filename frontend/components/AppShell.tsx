'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import gsap from 'gsap';
import {
  Activity,
  Database,
  FlaskConical,
  LayoutDashboard,
  Moon,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type { NavigationItem, NavRoute, SystemStatusResponse } from '@/lib/types';
import { useTheme } from './ThemeProvider';
import { CommandPalette } from './CommandPalette';

export const NAV_ITEMS: NavigationItem[] = [
  {
    href: '/',
    label: 'Overview',
    shortLabel: 'Overview',
    description: 'Cohort summary, normalization rules, and rejection totals',
    iconKey: 'overview',
  },
  {
    href: '/research',
    label: 'Research',
    shortLabel: 'Research',
    description: 'Epidemiological question, cohort count, and funnel steps',
    iconKey: 'research',
  },
  {
    href: '/explore',
    label: 'Explore',
    shortLabel: 'Explore',
    description: 'Manual aggregate queries for Diagnosis, Lab, and Drug',
    iconKey: 'explore',
  },
  {
    href: '/data-quality',
    label: 'Data quality',
    shortLabel: 'Quality',
    description: 'Normalization row rules and aggregate rejection totals',
    iconKey: 'quality',
  },
  {
    href: '/privacy',
    label: 'Privacy & limits',
    shortLabel: 'Privacy',
    description: 'k=10 threshold, date shifting, and differencing limitations',
    iconKey: 'privacy',
  },
];

function NavIcon({ iconKey, className }: { iconKey: NavigationItem['iconKey']; className?: string }) {
  const props = { className: className ?? 'h-[19px] w-[19px]', strokeWidth: 1.75 };
  switch (iconKey) {
    case 'overview':
      return <LayoutDashboard {...props} />;
    case 'research':
      return <Activity {...props} />;
    case 'explore':
      return <FlaskConical {...props} />;
    case 'quality':
      return <Database {...props} />;
    case 'privacy':
      return <ShieldCheck {...props} />;
  }
}

function BrandMark() {
  return (
    <div
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]"
      style={{
        background: 'linear-gradient(135deg, #c7b869 0%, #60ddbf 55%, #328679 100%)',
        boxShadow: '0 8px 20px -8px rgba(96, 221, 191, 0.45)',
      }}
      aria-hidden="true"
    >
      <ShieldCheck className="h-5 w-5 text-[#102420]" strokeWidth={2.1} />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() as NavRoute;
  const { resolvedTheme, toggleTheme } = useTheme();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);
  const [apiStatus, setApiStatus] = useState<SystemStatusResponse | null>(null);
  const searchBtnRef = useRef<HTMLButtonElement | null>(null);
  const navContainerRef = useRef<HTMLDivElement | null>(null);
  const navItemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const pillRef = useRef<HTMLDivElement | null>(null);
  const prevPillRef = useRef<{ left: number; width: number } | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  // Ctrl/Cmd+K global shortcut for page-jump palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Poll live backend status on mount and after CSV imports
  useEffect(() => {
    let active = true;
    const checkStatus = () => {
      fetch('/api/system/status', { cache: 'no-store' })
        .then(async (res) => {
          const json = (await res.json().catch(() => null)) as SystemStatusResponse | null;
          if (active && json) setApiStatus(json);
        })
        .catch(() => {
          if (active) {
            setApiStatus({
              status: 'offline',
              database_connected: false,
              clean_tables_ready: false,
              total_patients: null,
              min_count_threshold: 10,
              source: 'live_api',
            });
          }
        });
    };
    checkStatus();
    window.addEventListener('clinical-data-updated', checkStatus);
    return () => {
      active = false;
      window.removeEventListener('clinical-data-updated', checkStatus);
    };
  }, []);

  // Elastic stretch-then-retract highlight pill matching reference motion spec
  useLayoutEffect(() => {
    const container = navContainerRef.current;
    const pill = pillRef.current;
    const activeEl = navItemRefs.current[pathname];
    if (!container || !pill || !activeEl) return;

    const cRect = container.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    const nextLeft = aRect.left - cRect.left;
    const nextWidth = aRect.width;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const prev = prevPillRef.current;

    if (!prev || prefersReduced) {
      gsap.set(pill, { x: nextLeft, width: nextWidth, opacity: 1 });
      prevPillRef.current = { left: nextLeft, width: nextWidth };
      return;
    }

    const unionLeft = Math.min(prev.left, nextLeft);
    const unionRight = Math.max(prev.left + prev.width, nextLeft + nextWidth);
    const unionWidth = unionRight - unionLeft;

    gsap.killTweensOf(pill);
    const tl = gsap.timeline();
    tl.to(pill, {
      x: unionLeft,
      width: unionWidth,
      duration: 0.19,
      ease: 'power2.out',
    }).to(pill, {
      x: nextLeft,
      width: nextWidth,
      duration: 0.25,
      ease: 'power3.out',
    });

    prevPillRef.current = { left: nextLeft, width: nextWidth };
  }, [pathname]);

  // Keep pill aligned on window resize
  useEffect(() => {
    const onResize = () => {
      const container = navContainerRef.current;
      const pill = pillRef.current;
      const activeEl = navItemRefs.current[pathname];
      if (!container || !pill || !activeEl) return;
      const cRect = container.getBoundingClientRect();
      const aRect = activeEl.getBoundingClientRect();
      const left = aRect.left - cRect.left;
      const width = aRect.width;
      gsap.set(pill, { x: left, width });
      prevPillRef.current = { left, width };
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [pathname]);

  // Subtle staged entrance on route change (never animates suppressed values)
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const ctx = gsap.context(() => {
      const titleLines = root.querySelectorAll('.title-line');
      if (titleLines.length) {
        gsap.fromTo(
          titleLines,
          { yPercent: 110, opacity: 0 },
          {
            yPercent: 0,
            opacity: 1,
            duration: 0.62,
            stagger: 0.08,
            ease: 'power3.out',
          },
        );
      }

      const kpis = root.querySelectorAll('.kpi-item');
      if (kpis.length) {
        gsap.fromTo(
          kpis,
          { y: 10, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.45,
            stagger: 0.09,
            delay: 0.08,
            ease: 'power2.out',
          },
        );
      }

      const reveals = root.querySelectorAll('[data-reveal]');
      if (reveals.length) {
        gsap.fromTo(
          reveals,
          { y: 12, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.48,
            stagger: 0.07,
            delay: 0.14,
            ease: 'power2.out',
            clearProps: 'transform',
          },
        );
      }
    }, root);

    return () => ctx.revert();
  }, [pathname]);

  const handleThemeClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      toggleTheme({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
    },
    [toggleTheme],
  );

  return (
    <div className="relative z-10 min-h-screen">
      {/* Top navigation bar — scrolls with page like reference screenshots */}
      <header className="relative z-30 mx-auto flex h-[78px] max-w-[1600px] items-center justify-between gap-4 px-5 sm:px-7">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-3 whitespace-nowrap rounded-xl focus-visible:outline-2"
        >
          <BrandMark />
          <span
            className="text-[19px] font-semibold tracking-[-0.02em]"
            style={{ color: 'var(--text-main)' }}
          >
            verdant clinical
          </span>
        </Link>

        {/* Centered pill navigation with sliding/stretching accent highlight */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center"
        >
          <div
            ref={navContainerRef}
            className="relative flex items-center gap-1"
            onMouseLeave={() => setHoveredNav(null)}
          >
            <div
              ref={pillRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 left-0 rounded-full opacity-0"
              style={{
                background: 'var(--accent)',
                boxShadow: '0 8px 20px -10px var(--accent)',
              }}
            />
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href;
              const isHovered = hoveredNav === item.href && !active;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  ref={(el) => {
                    navItemRefs.current[item.href] = el;
                  }}
                  onMouseEnter={() => setHoveredNav(item.href)}
                  className="relative z-10 whitespace-nowrap rounded-full px-4 py-2 text-[14px] font-medium transition-colors"
                  style={{
                    color: active ? 'var(--accent-text)' : 'var(--text-main)',
                    fontWeight: active ? 600 : 500,
                    background: isHovered ? 'var(--surface-hover)' : 'transparent',
                  }}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>

        {/* Right round 44px glass icon buttons + live backend status pill */}
        <div className="flex shrink-0 items-center gap-2.5">
          {apiStatus ? (
            <span
              title={
                apiStatus.status === 'ok'
                  ? 'Connected to live FastAPI & SQLite backend'
                  : apiStatus.status === 'offline'
                    ? 'FastAPI backend offline or unreachable'
                    : 'Reference snapshot mode'
              }
              className="glass hidden sm:inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-medium"
              style={{
                color:
                  apiStatus.status === 'ok'
                    ? 'var(--accent)'
                    : apiStatus.status === 'offline'
                      ? 'var(--warning)'
                      : 'var(--text-muted)',
              }}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  background:
                    apiStatus.status === 'ok'
                      ? 'var(--accent)'
                      : apiStatus.status === 'offline'
                        ? 'var(--warning)'
                        : 'var(--text-subtle)',
                }}
              />
              {apiStatus.status === 'ok'
                ? 'Live API'
                : apiStatus.status === 'offline'
                  ? 'API Offline'
                  : 'Snapshot'}
            </span>
          ) : null}
          <button
            ref={searchBtnRef}
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open page search palette (Ctrl+K)"
            title="Search pages (⌘K)"
            className="glass flex h-11 w-11 items-center justify-center rounded-full transition-transform hover:scale-[1.03] active:scale-[0.97] cursor-pointer"
            style={{ color: 'var(--text-main)' }}
          >
            <Search className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={handleThemeClick}
            aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
            title={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
            className="glass flex h-11 w-11 items-center justify-center rounded-full transition-transform hover:scale-[1.03] active:scale-[0.97] cursor-pointer"
            style={{ color: 'var(--text-main)' }}
          >
            {resolvedTheme === 'dark' ? (
              <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} />
            ) : (
              <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} />
            )}
          </button>

          <Link
            href="/privacy"
            aria-label="Privacy and platform limits"
            title="Privacy & limits"
            className="flex h-11 w-11 items-center justify-center rounded-full transition-transform hover:scale-[1.03] active:scale-[0.97]"
            style={
              pathname === '/privacy'
                ? {
                    background: 'var(--accent)',
                    color: 'var(--accent-text)',
                    boxShadow: '0 8px 20px -8px var(--accent)',
                  }
                : { color: 'var(--text-main)' }
            }
          >
            {pathname === '/privacy' ? (
              <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={1.85} />
            ) : (
              <span className="glass flex h-11 w-11 items-center justify-center rounded-full">
                <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={1.75} />
              </span>
            )}
          </Link>
        </div>
      </header>

      {/* Fixed vertical glass icon rail (desktop) */}
      <aside
        aria-label="Quick page shortcuts"
        className="glass-rail fixed left-[21px] top-[185px] z-30 hidden md:flex w-[60px] flex-col items-center gap-2 rounded-full py-3.5"
      >
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search pages"
          className="group relative flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-white/10 cursor-pointer"
          style={{ color: 'var(--text-main)' }}
        >
          <Search className="h-[18px] w-[18px]" strokeWidth={1.75} />
          <span
            className="pointer-events-none absolute left-[58px] flex items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-medium opacity-0 transition-all duration-150 group-hover:translate-x-1 group-hover:opacity-100"
            style={{
              background: 'var(--surface-menu)',
              color: 'var(--text-main)',
              boxShadow: 'var(--shadow-glass)',
              border: '1px solid var(--border-glass)',
            }}
          >
            Jump to page
            <kbd
              className="rounded px-1.5 py-0.5 font-mono text-[10px]"
              style={{
                background: 'var(--surface-inset)',
                color: 'var(--text-muted)',
              }}
            >
              ⌘K
            </kbd>
          </span>
        </button>

        <div
          className="my-1 h-px w-6"
          style={{ background: 'var(--border-subtle)' }}
          aria-hidden="true"
        />

        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className="group relative flex h-10 w-10 items-center justify-center rounded-full transition-colors"
              style={{
                background: active ? 'var(--accent)' : 'transparent',
                color: active ? 'var(--accent-text)' : 'var(--text-main)',
              }}
            >
              <NavIcon iconKey={item.iconKey} className="h-[18px] w-[18px]" />
              <span
                className="pointer-events-none absolute left-[58px] whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-medium opacity-0 transition-all duration-150 group-hover:translate-x-1 group-hover:opacity-100"
                style={{
                  background: 'var(--surface-menu)',
                  color: 'var(--text-main)',
                  boxShadow: 'var(--shadow-glass)',
                  border: '1px solid var(--border-glass)',
                }}
              >
                {item.label}
              </span>
            </Link>
          );
        })}
      </aside>

      {/* Main content canvas aligned at x=107px on desktop */}
      <main
        ref={contentRef}
        className="mx-auto max-w-[1600px] px-4 pb-24 pt-2 sm:px-6 md:pl-[107px] md:pr-[24px] md:pb-12"
      >
        {children}
      </main>

      {/* Mobile bottom glass dock */}
      <nav
        aria-label="Mobile navigation"
        className="glass-rail fixed bottom-3 left-3 right-3 z-40 flex items-center justify-around rounded-full px-2 py-2 md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className="flex min-w-[56px] flex-col items-center gap-0.5 rounded-full px-2.5 py-1.5 text-[10.5px] font-medium transition-colors"
              style={{
                background: active ? 'var(--accent)' : 'transparent',
                color: active ? 'var(--accent-text)' : 'var(--text-main)',
              }}
            >
              <NavIcon iconKey={item.iconKey} className="h-[17px] w-[17px]" />
              <span className="truncate">{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={NAV_ITEMS}
        returnFocusRef={searchBtnRef}
      />
    </div>
  );
}
