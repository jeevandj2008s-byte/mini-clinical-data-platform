import type { Metadata } from 'next';
import { Urbanist, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/components/ThemeProvider';
import { AppShell } from '@/components/AppShell';

const urbanist = Urbanist({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-urbanist',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Verdant Clinical — Privacy-Preserving Data Platform',
  description:
    'Aggregate epidemiological query interface, cohort funnel analytics, and data quality reporting with strict k=10 suppression guarantees.',
  openGraph: {
    title: 'Verdant Clinical — Privacy-Preserving Data Platform',
    description:
      'Aggregate epidemiological query interface, cohort funnel analytics, and data quality reporting with strict k=10 suppression guarantees.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Verdant Clinical — Privacy-Preserving Data Platform',
    description:
      'Aggregate epidemiological query interface, cohort funnel analytics, and data quality reporting with strict k=10 suppression guarantees.',
  },
};

const themeInitScript = `
(function () {
  try {
    var stored = localStorage.getItem('clinical-theme');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    var mode = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'dark';
    var isDark = mode === 'dark' || (mode === 'system' && prefersDark);
    document.documentElement.classList.toggle('dark', isDark);
  } catch (e) {
    document.documentElement.classList.add('dark');
  }
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${urbanist.variable} ${jetbrainsMono.variable} dark`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen antialiased" suppressHydrationWarning>
        <ThemeProvider>
          <div className="botanical-backdrop" aria-hidden="true" />
          <div className="botanical-wash" aria-hidden="true" />
          <AppShell>{children}</AppShell>
        </ThemeProvider>
      </body>
    </html>
  );
}
