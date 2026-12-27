import { NextResponse } from 'next/server';
import { getUpstreamBaseUrl, proxyUpstream } from '@/lib/clinical-server';

export async function GET() {
  const baseUrl = getUpstreamBaseUrl();
  if (!baseUrl) {
    return NextResponse.json({
      status: 'snapshot',
      database_connected: false,
      clean_tables_ready: false,
      total_patients: null,
      min_count_threshold: 10,
      source: 'reference_snapshot',
    });
  }

  const proxied = await proxyUpstream('/api/system/status', undefined, 4000);
  if (proxied && proxied.status !== 503) {
    return proxied;
  }

  return NextResponse.json(
    {
      status: 'offline',
      database_connected: false,
      clean_tables_ready: false,
      total_patients: null,
      min_count_threshold: 10,
      source: 'live_api',
    },
    { status: 503 },
  );
}
