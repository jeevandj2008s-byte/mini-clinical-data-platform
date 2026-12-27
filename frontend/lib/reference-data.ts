import type { NormalizationRuleItem, RejectionItem } from './types';
import type { RawFunnelStep } from './privacy';

/**
 * Aggregate-only reference snapshot aligned with our verified full-dataset outputs.
 * Contains zero patient-level rows, identifiers, names, or individual dates.
 * When CLINICAL_API_BASE_URL is configured on the server, live FastAPI responses
 * replace this snapshot automatically.
 */

export const RESEARCH_QUESTION =
  'How many patients aged 18 or over when they started metformin, with type 2 diabetes, had at least one HbA1c above 5.7% after their first metformin date?';

export const RESEARCH_SUMMARY =
  'Aggregate epidemiological intersection computed across de-identified patients, conditions, generic medications, and standardized LOINC 4548-4 (%) lab observations.';

export const REFERENCE_FUNNEL_STEPS: RawFunnelStep[] = [
  {
    id: 'ingested',
    order: 1,
    title: 'De-identified patients',
    description:
      'Distinct pseudonymous patient records admitted into clean SQLite tables after PII removal.',
    patient_count: 3539,
  },
  {
    id: 'lab-recorded',
    order: 2,
    title: 'Patients with HbA1c observation',
    description:
      'Subset with at least one standardized LOINC 4548-4 observation normalized to percentage units (%).',
    patient_count: 1786,
  },
  {
    id: 'hba1c-elevated',
    order: 3,
    title: 'Elevated HbA1c (> 5.7%)',
    description:
      'Patients with at least one numeric HbA1c reading strictly exceeding 5.7%.',
    patient_count: 1400,
  },
  {
    id: 't2d-diagnosis',
    order: 4,
    title: 'Type 2 Diabetes (44054006)',
    description:
      'Patients matching SNOMED CT code 44054006 (Diabetes) in clean_conditions.',
    patient_count: 382,
  },
  {
    id: 't2d-metformin-18',
    order: 5,
    title: 'T2D + Metformin (Age >= 18)',
    description:
      'Type 2 diabetes patients aged 18 or over at their earliest metformin prescription.',
    patient_count: 215,
  },
  {
    id: 'research-cohort',
    order: 6,
    title: 'HbA1c > 5.7% after first Metformin',
    description:
      'Final intersection with >= 1 HbA1c > 5.7% on a strictly later calendar day.',
    patient_count: 66,
  },
];

// Reference aggregate lookup tables (no patient IDs, no row arrays).
export const REFERENCE_DIAGNOSES: Array<{
  code: string;
  description: string;
  patient_count: number;
}> = [
  { code: '444814009', description: 'Viral sinusitis (disorder)', patient_count: 2361 },
  { code: '162864005', description: 'Body mass index 30+ - obesity (finding)', patient_count: 1863 },
  { code: '195662009', description: 'Acute viral pharyngitis (disorder)', patient_count: 1645 },
  { code: '15777000', description: 'Prediabetes', patient_count: 1516 },
  { code: '271737000', description: 'Anemia (disorder)', patient_count: 1493 },
  { code: '44054006', description: 'Diabetes', patient_count: 382 },
  { code: '59621000', description: 'Hypertension', patient_count: 614 },
  { code: '60951000119105', description: 'Blindness due to type 2 diabetes mellitus (rare cohort)', patient_count: 1 },
];

export const REFERENCE_DRUGS: Array<{
  generic_name: string;
  patient_count: number;
}> = [
  { generic_name: 'acetaminophen', patient_count: 1678 },
  { generic_name: 'simvastatin', patient_count: 1123 },
  { generic_name: 'naproxen', patient_count: 1106 },
  { generic_name: 'amlodipine', patient_count: 925 },
  { generic_name: 'lisinopril', patient_count: 830 },
  { generic_name: 'metformin', patient_count: 215 },
  { generic_name: 'vancomycin', patient_count: 6 },
];

export interface ReferenceLabRule {
  code: string;
  label: string;
  units: string;
  matches: (op: string, value: number) => number | null;
}

export const REFERENCE_LAB_RULES: ReferenceLabRule[] = [
  {
    code: '4548-4',
    label: 'Hemoglobin A1c (HbA1c)',
    units: '%',
    matches: (op, value) => {
      if (op === 'gt' && value === 5.7) return 1400;
      if (op === 'gte' && value === 6.5) return 85;
      if (op === 'gt' && value === 6.5) return 84;
      if (op === 'gt' && value === 9.0) return 1;
      if (op === 'gt' && value >= 12.0) return 0;
      if (op === 'lt' && value === 5.7) return 458;
      return null;
    },
  },
];

export const REFERENCE_NORMALIZATION_RULES: NormalizationRuleItem[] = [
  {
    rule_id: 'NORM-01',
    table: 'all tables',
    rule_name: 'Standardize calendar dates (YYYY-MM-DD)',
    description:
      'Standardize all dates/timestamps to YYYY-MM-DD (preserving calendar dates); reject invalid/impossible dates.',
    rows_affected: 1851619,
    unit: 'rows',
  },
  {
    rule_id: 'NORM-02',
    table: 'medications',
    rule_name: 'Canonicalize generic drug names',
    description:
      "Standardize medication descriptions to generic drug names (e.g., metformin variants -> 'metformin').",
    rows_affected: 371210,
    unit: 'rows',
  },
  {
    rule_id: 'NORM-03',
    table: 'observations',
    rule_name: 'Enforce single unit per LOINC test',
    description:
      "Standardize observation units to one canonical unit per LOINC test (4548-4 HbA1c -> '%'); reject incompatible/non-numeric units or values.",
    rows_affected: 14680,
    unit: 'rows',
  },
  {
    rule_id: 'NORM-04',
    table: 'all tables',
    rule_name: 'Deduplicate & reject blank fields',
    description:
      'Detect/remove duplicate rows and reject rows missing required non-blank fields.',
    rows_affected: 1289,
    unit: 'rows',
  },
  {
    rule_id: 'NORM-05',
    table: 'child tables',
    rule_name: 'Verify patient referential integrity',
    description:
      'Verify every condition, medication, and observation references a valid patient Id.',
    rows_affected: 0,
    unit: 'rows',
  },
];

export const REFERENCE_REJECTIONS: RejectionItem[] = [
  {
    file: 'observations.csv',
    reason: 'duplicate_row',
    rows_rejected: 1289,
  },
];

export const EXPLORE_EXAMPLES = {
  diagnosis: [
    { label: 'Type 2 Diabetes (44054006)', code: '44054006' },
    { label: 'Viral sinusitis (444814009)', code: '444814009' },
    { label: 'Suppressed rare code (60951000119105)', code: '60951000119105' },
  ],
  lab: [
    { label: 'HbA1c > 5.7%', code: '4548-4', op: 'gt' as const, value: '5.7', units: '%' },
    { label: 'HbA1c ≥ 6.5%', code: '4548-4', op: 'gte' as const, value: '6.5', units: '%' },
    { label: 'HbA1c > 9.0% (suppressed)', code: '4548-4', op: 'gt' as const, value: '9.0', units: '%' },
  ],
  drug: [
    { label: 'metformin', generic_name: 'metformin' },
    { label: 'acetaminophen', generic_name: 'acetaminophen' },
    { label: 'vancomycin (suppressed)', generic_name: 'vancomycin' },
  ],
};
