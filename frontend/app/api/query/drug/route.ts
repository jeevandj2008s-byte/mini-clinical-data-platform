import { NextRequest, NextResponse } from 'next/server';
import { proxyUpstream, resolveReferenceDrug } from '@/lib/clinical-server';
import { validateDrugInput } from '@/lib/privacy';

export async function GET(req: NextRequest) {
  const genericName = req.nextUrl.searchParams.get('generic_name') ?? '';
  const validationError = validateDrugInput(genericName);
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

  const proxied = await proxyUpstream('/query/drug', {
    generic_name: genericName.trim(),
  });
  if (proxied) return proxied;

  return resolveReferenceDrug(genericName);
}
