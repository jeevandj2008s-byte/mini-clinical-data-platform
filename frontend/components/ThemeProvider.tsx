'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ThemeMode } from '@/lib/types';

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: 'dark' | 'light';
  setThemeMode: (mode: ThemeMode, origin?: { x: number; y: number }) => void;
  toggleTheme: (origin?: { x: number; y: number }) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const THEME_STORAGE_KEY = 'clinical-theme';

function computeResolvedTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  if (typeof window !== 'undefined') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>('dark');
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
        const initial: ThemeMode =
          saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'dark';
        setMode(initial);
        const resolved = computeResolvedTheme(initial);
        setResolvedTheme(resolved);
        document.documentElement.classList.toggle('dark', resolved === 'dark');
      } catch {
        document.documentElement.classList.add('dark');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mode !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const next = mq.matches ? 'dark' : 'light';
      setResolvedTheme(next);
      document.documentElement.classList.toggle('dark', next === 'dark');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [mode]);

  const applyThemeTransition = useCallback(
    (nextMode: ThemeMode, origin?: { x: number; y: number }) => {
      const nextResolved = computeResolvedTheme(nextMode);
      const commit = () => {
        setMode(nextMode);
        setResolvedTheme(nextResolved);
        document.documentElement.classList.toggle('dark', nextResolved === 'dark');
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, nextMode);
        } catch {
          // Ignore storage quota errors
        }
      };

      const prefersReduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => { ready: Promise<void> };
      };

      if (
        !prefersReduced &&
        origin &&
        typeof doc.startViewTransition === 'function' &&
        nextResolved !== resolvedTheme
      ) {
        const x = origin.x;
        const y = origin.y;
        const endRadius = Math.hypot(
          Math.max(x, window.innerWidth - x),
          Math.max(y, window.innerHeight - y),
        );

        const transition = doc.startViewTransition(() => {
          commit();
        });

        transition.ready
          .then(() => {
            document.documentElement.animate(
              {
                clipPath: [
                  `circle(0px at ${x}px ${y}px)`,
                  `circle(${endRadius}px at ${x}px ${y}px)`,
                ],
              },
              {
                duration: 600,
                easing: 'cubic-bezier(0.25, 0.6, 0.35, 1)',
                pseudoElement: '::view-transition-new(root)',
              },
            );
          })
          .catch(() => {
            // Fallback already committed synchronously
          });
      } else {
        commit();
      }
    },
    [resolvedTheme],
  );

  const toggleTheme = useCallback(
    (origin?: { x: number; y: number }) => {
      const nextMode: ThemeMode = resolvedTheme === 'dark' ? 'light' : 'dark';
      applyThemeTransition(nextMode, origin);
    },
    [resolvedTheme, applyThemeTransition],
  );

  return (
    <ThemeContext.Provider
      value={{
        mode,
        resolvedTheme,
        setThemeMode: applyThemeTransition,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
