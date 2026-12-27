import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const filePath = path.join(
      process.cwd(),
      'public',
      'downloads',
      'verdant-clinical-dashboard.zip',
    );
    const buffer = await readFile(filePath);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="verdant-clinical-dashboard.zip"',
        'Content-Length': String(buffer.byteLength),
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'ZIP bundle not found on server.' },
      { status: 404 },
    );
  }
}
