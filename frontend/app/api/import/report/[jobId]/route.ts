import { NextRequest, NextResponse } from 'next/server';
import { proxyUpstream } from '@/lib/clinical-server';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  const { jobId } = await context.params;
  const safeJobId = encodeURIComponent(jobId);
  const proxied = await proxyUpstream(`/api/import/report/${safeJobId}`);
  if (proxied) return proxied;

  return NextResponse.json(
    { detail: 'CLINICAL_API_BASE_URL is not configured.' },
    { status: 503 },
  );
}
