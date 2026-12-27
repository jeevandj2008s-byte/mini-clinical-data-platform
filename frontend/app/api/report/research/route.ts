import { NextResponse } from 'next/server';
import {
  getReferenceResearchReport,
  proxyUpstream,
} from '@/lib/clinical-server';

export async function GET() {
  const proxied = await proxyUpstream('/report/research');
  if (proxied) return proxied;

  return NextResponse.json(getReferenceResearchReport());
}
