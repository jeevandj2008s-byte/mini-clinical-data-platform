import { NextRequest } from 'next/server';
import { proxyUpstreamUpload } from '@/lib/clinical-server';

export async function POST(req: NextRequest) {
  const formData = await req.formData();
  return proxyUpstreamUpload('/api/import/upload', formData);
}
