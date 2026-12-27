import { NextResponse } from 'next/server';
import {
  getReferenceNormalizationReport,
  proxyUpstream,
} from '@/lib/clinical-server';

export async function GET() {
  const proxied = await proxyUpstream('/report/normalization');
  if (proxied) return proxied;

  return NextResponse.json(getReferenceNormalizationReport());
}
