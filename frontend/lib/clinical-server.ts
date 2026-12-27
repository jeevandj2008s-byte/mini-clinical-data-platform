import { NextResponse } from 'next/server';
import {
  PRIVACY_THRESHOLD,
  SUPPRESSION_MESSAGE,
  buildQueryUrl,
  isSuppressedCount,
  parseUpstreamBaseUrl,
  suppressCohortFunnel,
} from './privacy';
import {
  REFERENCE_DIAGNOSES,
  REFERENCE_DRUGS,
  REFERENCE_FUNNEL_STEPS,
  REFERENCE_LAB_RULES,
  REFERENCE_NORMALIZATION_RULES,
  REFERENCE_REJECTIONS,
  RESEARCH_QUESTION,
  RESEARCH_SUMMARY,
} from './reference-data';
import type {
  DashboardDistributionResponse,
  NormalizationReportResponse,
  QuerySuccessResponse,
  QuerySuppressedResponse,
  RejectionReportResponse,
  ResearchReportResponse,
} from './types';

export function getUpstreamBaseUrl(): string | null {
  return parseUpstreamBaseUrl(process.env.CLINICAL_API_BASE_URL);
}

/**
 * Proxies read-only GET requests to the FastAPI backend when CLINICAL_API_BASE_URL
 * is configured to a valid http(s) URL. Preserves HTTP status codes (including 403 privacy suppression).
 */
export async function proxyUpstream(
  path: string,
  params?: Record<string, string | number | undefined | null>,
  timeoutMs = 15000,
): Promise<NextResponse | null> {
  const baseUrl = getUpstreamBaseUrl();
  if (!baseUrl) return null;

  const target = buildQueryUrl(`${baseUrl}${path}`, params ?? {});
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(target, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await res.json()
      : { detail: await res.text() };

    if (!res.ok) {
      return NextResponse.json(
        {
          ...data,
          suppressed: res.status === 403,
          status: res.status,
          source: 'live_api',
        },
        { status: res.status },
      );
    }

    return NextResponse.json(
      { ...data, suppressed: false, source: 'live_api' },
      { status: res.status },
    );
  } catch {
    return NextResponse.json(
      {
        suppressed: false,
        status: 503,
        detail: 'Could not reach the configured FastAPI clinical backend.',
        message: 'Backend server offline or unreachable.',
      },
      { status: 503 },
    );
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Proxies multipart CSV FormData uploads to the FastAPI backend.
 */
export async function proxyUpstreamUpload(
  path: string,
  formData: FormData,
): Promise<NextResponse> {
  const baseUrl = getUpstreamBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      {
        status: 503,
        detail: 'CLINICAL_API_BASE_URL is not configured; live FastAPI backend is required for CSV imports.',
      },
      { status: 503 },
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      body: formData,
      cache: 'no-store',
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await res.json()
      : { detail: await res.text() };
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json(
      {
        status: 503,
        detail: 'Could not reach the configured FastAPI backend during CSV upload.',
      },
      { status: 503 },
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function buildSuppressedResponse(
  detail: string = SUPPRESSION_MESSAGE,
): NextResponse<QuerySuppressedResponse> {
  return NextResponse.json(
    {
      suppressed: true,
      status: 403,
      detail,
      message: detail,
      source: 'reference_snapshot',
    },
    { status: 403 },
  );
}

export function buildAggregateSuccess(
  query_type: QuerySuccessResponse['query_type'],
  patient_count: number,
  label: string,
  parameters: Record<string, string | number>,
): NextResponse<QuerySuccessResponse | QuerySuppressedResponse> {
  if (isSuppressedCount(patient_count, PRIVACY_THRESHOLD)) {
    return buildSuppressedResponse();
  }
  return NextResponse.json({
    query_type,
    patient_count,
    suppressed: false,
    label,
    parameters,
    source: 'reference_snapshot',
  });
}

export function getReferenceResearchReport(): ResearchReportResponse {
  const steps = suppressCohortFunnel(REFERENCE_FUNNEL_STEPS, PRIVACY_THRESHOLD);
  const lastStep = steps[steps.length - 1];
  return {
    source: 'reference_snapshot',
    question: RESEARCH_QUESTION,
    summary: RESEARCH_SUMMARY,
    threshold: PRIVACY_THRESHOLD,
    final_count: lastStep ? lastStep.patient_count : null,
    final_suppressed: lastStep ? lastStep.suppressed : true,
    ...(lastStep?.suppressed
      ? { suppression_message: lastStep.suppression_reason ?? SUPPRESSION_MESSAGE }
      : {}),
    steps,
  };
}

export function getReferenceNormalizationReport(): NormalizationReportResponse {
  const total = REFERENCE_NORMALIZATION_RULES.reduce(
    (sum, item) => sum + item.rows_affected,
    0,
  );
  return {
    source: 'reference_snapshot',
    note: 'Counts reflect normalized CSV rows affected by each rule — not distinct patient counts.',
    total_rows_affected: total,
    rules: REFERENCE_NORMALIZATION_RULES,
  };
}

export function getReferenceRejectionReport(): RejectionReportResponse {
  const fileTotals = new Map<string, number>();
  let total = 0;
  for (const row of REFERENCE_REJECTIONS) {
    total += row.rows_rejected;
    fileTotals.set(row.file, (fileTotals.get(row.file) ?? 0) + row.rows_rejected);
  }
  return {
    source: 'reference_snapshot',
    note: 'Aggregate totals grouped by source file and validation reason only. Individual rejected rows are never exposed.',
    total_rows_rejected: total,
    by_file: Array.from(fileTotals.entries())
      .map(([file, rows_rejected]) => ({ file, rows_rejected }))
      .sort((a, b) => b.rows_rejected - a.rows_rejected),
    by_reason: [...REFERENCE_REJECTIONS].sort(
      (a, b) => b.rows_rejected - a.rows_rejected,
    ),
  };
}

export function getReferenceDistribution(): DashboardDistributionResponse {
  return {
    source: 'reference_snapshot',
    threshold: PRIVACY_THRESHOLD,
    diagnoses: REFERENCE_DIAGNOSES.filter((d) => d.patient_count >= PRIVACY_THRESHOLD),
    drugs: REFERENCE_DRUGS.filter((d) => d.patient_count >= PRIVACY_THRESHOLD),
    labs: [
      { code: '4548-4', description: 'Hemoglobin A1c/Hemoglobin.total in Blood', units: '%', patient_count: 1786 },
    ],
  };
}

export function resolveReferenceDiagnosis(rawQuery: string) {
  const q = rawQuery.trim().toLowerCase();
  const match = REFERENCE_DIAGNOSES.find(
    (d) =>
      d.code.toLowerCase() === q ||
      d.description.toLowerCase().includes(q),
  );
  if (!match) {
    return buildAggregateSuccess('diagnosis', 0, `Diagnosis matching "${rawQuery.trim()}"`, {
      code: rawQuery.trim(),
    });
  }
  return buildAggregateSuccess(
    'diagnosis',
    match.patient_count,
    `${match.description} (${match.code})`,
    { code: rawQuery.trim() },
  );
}

export function resolveReferenceDrug(rawName: string) {
  const q = rawName.trim().toLowerCase();
  const match = REFERENCE_DRUGS.find((d) => d.generic_name.toLowerCase() === q);
  if (!match) {
    return buildAggregateSuccess('drug', 0, `Medication "${rawName.trim()}"`, {
      generic_name: rawName.trim(),
    });
  }
  return buildAggregateSuccess(
    'drug',
    match.patient_count,
    `Patients prescribed ${match.generic_name}`,
    { generic_name: match.generic_name },
  );
}

export function resolveReferenceLab(
  code: string,
  op: string,
  value: number,
  units: string,
) {
  const rule = REFERENCE_LAB_RULES.find(
    (r) => r.code.toLowerCase() === code.trim().toLowerCase(),
  );
  if (!rule) {
    return buildAggregateSuccess(
      'lab',
      0,
      `Observation ${code.trim()} ${op} ${value} ${units.trim()}`,
      { code: code.trim(), op, value, units: units.trim() },
    );
  }
  if (rule.units.toLowerCase() !== units.trim().toLowerCase()) {
    return NextResponse.json(
      {
        suppressed: false,
        status: 400,
        detail: `Unit mismatch for ${rule.label}. Expected "${rule.units}".`,
        message: `Invalid units for LOINC ${rule.code}. Expected "${rule.units}".`,
      },
      { status: 400 },
    );
  }
  const matchedCount = rule.matches(op, value);
  if (matchedCount === null) {
    return NextResponse.json(
      {
        suppressed: false,
        status: 404,
        detail:
          'This exact numeric threshold is not pre-computed in the standalone reference snapshot. Connect CLINICAL_API_BASE_URL to query live SQLite records, or select one of the example thresholds.',
        message:
          'Threshold not available in reference snapshot. Try an example chip or connect the live FastAPI backend.',
      },
      { status: 404 },
    );
  }
  const symbolMap: Record<string, string> = {
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    eq: '=',
  };
  return buildAggregateSuccess(
    'lab',
    matchedCount,
    `${rule.label} (${rule.code}) ${symbolMap[op] ?? op} ${value} ${rule.units}`,
    { code: rule.code, op, value, units: rule.units },
  );
}
