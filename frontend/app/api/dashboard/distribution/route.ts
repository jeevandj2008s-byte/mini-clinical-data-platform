import { NextResponse } from 'next/server';
import { getReferenceDistribution, proxyUpstream } from '@/lib/clinical-server';

export async function GET() {
  const proxied = await proxyUpstream('/api/dashboard/distribution');
  if (proxied) return proxied;

  return NextResponse.json(getReferenceDistribution());
}
