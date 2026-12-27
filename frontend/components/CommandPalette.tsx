'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Search } from 'lucide-react';
import type { NavigationItem } from '@/lib/types';

export function CommandPalette({
  open,
  onClose,
  items,
  returnFocusRef,
}: {
  open: boolean;
  onClose: () => void;
  items: NavigationItem[];
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const prevOpenRef = useRef(open);

  useEffect(() => {
    if (prevOpenRef.current && !open) {
      returnFocusRef?.current?.focus?.();
    }
    prevOpenRef.current = open;
  }, [open, returnFocusRef]);

  if (!open) return null;
  return <CommandPaletteDialog onClose={onClose} items={items} />;
}

function CommandPaletteDialog({
  onClose,
  items,
}: {
  onClose: () => void;
  items: NavigationItem[];
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0,
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        router.push(filtered[activeIndex].href);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filtered, activeIndex, onClose, router]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Jump to page"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        background: 'var(--surface-backdrop)',
        WebkitBackdropFilter: 'blur(12px)',
        backdropFilter: 'blur(12px)',
      }}
    >
      <div
        className="w-full max-w-[640px] overflow-hidden rounded-[20px] border transition-all duration-200"
        style={{
          background: 'var(--surface-menu)',
          borderColor: 'var(--border-glass-top)',
          boxShadow: 'var(--shadow-overlay)',
        }}
      >
        <div
          className="flex items-center gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search
            className="h-4.5 w-4.5 shrink-0"
            style={{ color: 'var(--text-muted)' }}
            strokeWidth={1.8}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Jump to a page…"
            aria-label="Filter pages"
            className="w-full bg-transparent text-[15px] outline-none placeholder:opacity-60"
            style={{ color: 'var(--text-main)' }}
          />
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium cursor-pointer"
            style={{
              borderColor: 'var(--border-glass)',
              color: 'var(--text-muted)',
              background: 'var(--surface-inset)',
            }}
          >
            esc
          </button>
        </div>

        <div className="p-2.5">
          <div
            className="px-3 pb-1.5 pt-1 text-[11px] font-semibold tracking-[0.06em]"
            style={{ color: 'var(--text-subtle)' }}
          >
            PAGES
          </div>
          {filtered.length === 0 ? (
            <p
              className="px-3 py-6 text-center text-[13.5px]"
              style={{ color: 'var(--text-muted)' }}
            >
              No matching pages found.
            </p>
          ) : (
            <ul className="space-y-1">
              {filtered.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li key={item.href}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        router.push(item.href);
                        onClose();
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors cursor-pointer"
                      style={{
                        background: isActive ? 'var(--surface-hover)' : 'transparent',
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                          style={{
                            background: isActive ? 'var(--accent-soft)' : 'var(--surface-inset)',
                            color: isActive ? 'var(--accent)' : 'var(--text-muted)',
                          }}
                        >
                          <ArrowUpRight className="h-4 w-4" strokeWidth={1.85} />
                        </span>
                        <div className="min-w-0">
                          <div
                            className="text-[14px] font-semibold leading-tight"
                            style={{ color: 'var(--text-main)' }}
                          >
                            {item.label}
                          </div>
                          <div
                            className="mt-0.5 truncate text-[12px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {item.description}
                          </div>
                        </div>
                      </div>
                      <span
                        className="shrink-0 text-[12px]"
                        style={{ color: 'var(--text-subtle)' }}
                      >
                        Go
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div
          className="flex items-center justify-between border-t px-5 py-2.5 text-[11.5px]"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-subtle)',
          }}
        >
          <span>Navigation only — patient search is disabled by privacy design.</span>
          <span className="font-mono">↑↓ · Enter</span>
        </div>
      </div>
    </div>
  );
}
