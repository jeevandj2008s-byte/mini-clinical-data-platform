import type { CohortFunnelStep, LabOperator } from './types';

export const PRIVACY_THRESHOLD = 10;

export const SUPPRESSION_MESSAGE =
  'Result suppressed to protect patient privacy (fewer than 10 matching patients).';

export const DIFFERENCING_SUPPRESSION_MESSAGE =
  'Step hidden to prevent small-group inference via subtraction between cohort steps.';

export const ACCEPTED_LAB_OPERATORS: readonly LabOperator[] = [
  'gt',
  'gte',
  'lt',
  'lte',
  'eq',
] as const;

/**
 * Primary k-anonymity cell suppression rule.
 * Counts strictly between 1 and threshold - 1 (i.e. 1..9) are suppressed.
 * Zero is preserved so valid empty query results render as returned by the API.
 */
export function isSuppressedCount(
  count: number,
  threshold: number = PRIVACY_THRESHOLD,
): boolean {
  if (!Number.isFinite(count) || count < 0) {
    return true;
  }
  return count > 0 && count < threshold;
}

export interface RawFunnelStep {
  id: string;
  order: number;
  title: string;
  description: string;
  patient_count: number;
}

/**
 * Enforces both primary cell suppression (1 <= count < k) and iterative
 * secondary differencing suppression on a cohort funnel:
 * no pair of *visible* steps may differ by 1..9 patients, preventing attackers
 * from recovering a suppressed cell by subtracting two shown counts.
 */
export function suppressCohortFunnel(
  rawSteps: RawFunnelStep[],
  threshold: number = PRIVACY_THRESHOLD,
): CohortFunnelStep[] {
  const ordered = [...rawSteps].sort((a, b) => a.order - b.order);

  const state: Array<{
    raw: RawFunnelStep;
    suppressed: boolean;
    reason?: string;
  }> = ordered.map((raw) => {
    if (isSuppressedCount(raw.patient_count, threshold)) {
      return {
        raw,
        suppressed: true,
        reason: SUPPRESSION_MESSAGE,
      };
    }
    return { raw, suppressed: false };
  });

  // Iteratively hide a step whenever any two currently visible steps differ by 1..(threshold-1).
  let changed = true;
  while (changed) {
    changed = false;
    const visibleIndices: number[] = [];
    for (let i = 0; i < state.length; i++) {
      if (!state[i].suppressed) {
        visibleIndices.push(i);
      }
    }

    for (let a = 0; a < visibleIndices.length; a++) {
      for (let b = a + 1; b < visibleIndices.length; b++) {
        const idxA = visibleIndices[a];
        const idxB = visibleIndices[b];
        const diff = Math.abs(
          state[idxA].raw.patient_count - state[idxB].raw.patient_count,
        );
        if (diff > 0 && diff < threshold) {
          // Prefer suppressing the later / smaller downstream step while keeping anchor context.
          const targetIdx =
            state[idxB].raw.patient_count <= state[idxA].raw.patient_count
              ? idxB
              : idxA;
          state[targetIdx].suppressed = true;
          state[targetIdx].reason = DIFFERENCING_SUPPRESSION_MESSAGE;
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }

  return state.map(({ raw, suppressed, reason }) => ({
    id: raw.id,
    order: raw.order,
    title: raw.title,
    description: raw.description,
    patient_count: suppressed ? null : raw.patient_count,
    suppressed,
    ...(suppressed ? { suppression_reason: reason } : {}),
  }));
}

/**
 * Safely constructs a query URL with URLSearchParams so characters like '%'
 * in lab units are properly percent-encoded.
 */
export function buildQueryUrl(
  basePath: string,
  params: Record<string, string | number | undefined | null>,
): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      sp.set(key, String(value).trim());
    }
  }
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export function validateDiagnosisInput(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) {
    return 'Enter a SNOMED code or diagnosis description.';
  }
  if (trimmed.length > 120) {
    return 'Diagnosis query must be 120 characters or fewer.';
  }
  return null;
}

export function validateDrugInput(genericName: string): string | null {
  const trimmed = genericName.trim();
  if (!trimmed) {
    return 'Enter a generic medication name (for example, metformin).';
  }
  if (trimmed.length > 100) {
    return 'Medication name must be 100 characters or fewer.';
  }
  return null;
}

export function validateLabInput(input: {
  code: string;
  op: string;
  value: string;
  units: string;
}): string | null {
  if (!input.code.trim()) {
    return 'Enter a LOINC observation code (for example, 4548-4).';
  }
  if (!ACCEPTED_LAB_OPERATORS.includes(input.op as LabOperator)) {
    return 'Choose a valid comparison operator (gt, gte, lt, lte, or eq).';
  }
  const trimmedValue = input.value.trim();
  if (!trimmedValue) {
    return 'Enter a numeric threshold value.';
  }
  const parsed = Number(trimmedValue);
  if (!Number.isFinite(parsed)) {
    return 'Threshold value must be a valid finite number.';
  }
  if (!input.units.trim()) {
    return 'Enter the measurement unit (for example, %).';
  }
  return null;
}

/**
 * Validates an optional FastAPI upstream base URL from environment config.
 * Rejects blank values, literal quotes, and non-URL placeholder strings
 * so standalone mode never fails with 503 on malformed env injections.
 */
export function parseUpstreamBaseUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    return trimmed.replace(/\/+$/, '');
  } catch {
    return null;
  }
}
