import { NextRequest, NextResponse } from 'next/server';
import { proxyUpstream, resolveReferenceLab } from '@/lib/clinical-server';
import { validateLabInput } from '@/lib/privacy';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code') ?? '';
  const op = req.nextUrl.searchParams.get('op') ?? '';
  const value = req.nextUrl.searchParams.get('value') ?? '';
  const units = req.nextUrl.searchParams.get('units') ?? '';

  const validationError = validateLabInput({ code, op, value, units });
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

  const proxied = await proxyUpstream('/query/lab', {
    code: code.trim(),
    op: op.trim(),
    value: value.trim(),
    units: units.trim(),
  });
  if (proxied) return proxied;

  return resolveReferenceLab(code, op, Number(value.trim()), units);
}
