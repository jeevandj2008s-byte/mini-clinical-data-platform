import { NextResponse } from 'next/server';
import {
  buildAggregateSuccess,
  getReferenceResearchReport,
  proxyUpstream,
} from '@/lib/clinical-server';

export async function GET() {
  const proxied = await proxyUpstream('/query/research');
  if (proxied) return proxied;

  const report = getReferenceResearchReport();
  if (report.final_suppressed || report.final_count === null) {
    return NextResponse.json(
      {
        suppressed: true,
        status: 403,
        detail:
          report.suppression_message ||
          'Research cohort suppressed to protect patient privacy.',
        message:
          report.suppression_message ||
          'Research cohort suppressed to protect patient privacy.',
        source: 'reference_snapshot',
      },
      { status: 403 },
    );
  }

  return buildAggregateSuccess(
    'research',
    report.final_count,
    'HbA1c > 5.7% + Type 2 Diabetes + Metformin',
    {},
  );
}
