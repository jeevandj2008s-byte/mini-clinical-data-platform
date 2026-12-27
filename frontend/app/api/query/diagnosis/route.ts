import { NextRequest, NextResponse } from 'next/server';
import { proxyUpstream, resolveReferenceDiagnosis } from '@/lib/clinical-server';
import { validateDiagnosisInput } from '@/lib/privacy';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code') ?? '';
  const validationError = validateDiagnosisInput(code);
  if (validationError) {
    return NextResponse.json(
      {
        suppressed: false,
        status: 400,
        detail: validationError,
        message: validationError,
      },
      { status: 400 },
    );
  }

  const proxied = await proxyUpstream('/query/diagnosis', { code: code.trim() });
  if (proxied) return proxied;

  return resolveReferenceDiagnosis(code);
}
