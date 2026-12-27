import { NextResponse } from 'next/server';
import {
  getReferenceRejectionReport,
  proxyUpstream,
} from '@/lib/clinical-server';

export async function GET() {
  const proxied = await proxyUpstream('/report/rejections');
  if (proxied) return proxied;

  return NextResponse.json(getReferenceRejectionReport());
}
