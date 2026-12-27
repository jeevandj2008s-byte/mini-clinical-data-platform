import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="glass max-w-md rounded-[18px] p-8 text-center">
        <p
          className="font-mono text-[13px] font-semibold tracking-[0.06em]"
          style={{ color: 'var(--accent)' }}
        >
          404
        </p>
        <h1
          className="mt-2 text-[28px] font-semibold leading-tight tracking-[-0.02em]"
          style={{ color: 'var(--text-main)' }}
        >
          Page not found
        </h1>
        <p
          className="mt-2 text-[14px] leading-relaxed"
          style={{ color: 'var(--text-muted)' }}
        >
          The requested page does not exist in this clinical dashboard.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-10 items-center gap-2 rounded-full px-5 text-[13.5px] font-semibold transition-transform hover:scale-[1.02]"
          style={{
            background: 'var(--accent)',
            color: 'var(--accent-text)',
          }}
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.9} />
          Back to Overview
        </Link>
      </div>
    </div>
  );
}
