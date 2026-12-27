import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSuppressedCount,
  suppressCohortFunnel,
  buildQueryUrl,
  validateDiagnosisInput,
  validateDrugInput,
  validateLabInput,
  parseUpstreamBaseUrl,
} from './privacy';

test('isSuppressedCount suppresses 1..9 and allows 0 or >=10', () => {
  assert.equal(isSuppressedCount(0), false);
  for (let n = 1; n <= 9; n++) {
    assert.equal(isSuppressedCount(n), true, `Expected ${n} to be suppressed`);
  }
  assert.equal(isSuppressedCount(10), false);
  assert.equal(isSuppressedCount(66), false);
  assert.equal(isSuppressedCount(382), false);
  assert.equal(isSuppressedCount(-1), true);
  assert.equal(isSuppressedCount(Number.NaN), true);
});

test('suppressCohortFunnel preserves valid steps when all pairwise diffs >= 10', () => {
  const steps = suppressCohortFunnel([
    { id: 'all', order: 1, title: 'All', description: 'a', patient_count: 1840 },
    { id: 'hba1c', order: 2, title: 'HbA1c', description: 'b', patient_count: 1400 },
    { id: 'dm', order: 3, title: 'T2D', description: 'c', patient_count: 382 },
    { id: 'cohort', order: 4, title: 'Cohort', description: 'd', patient_count: 66 },
  ]);

  assert.equal(steps.every((s) => !s.suppressed), true);
  assert.deepEqual(
    steps.map((s) => s.patient_count),
    [1840, 1400, 382, 66],
  );
});

test('suppressCohortFunnel hides small cells and prevents differencing attacks (diff 1..9)', () => {
  const steps = suppressCohortFunnel([
    { id: 's1', order: 1, title: 'Total', description: 'a', patient_count: 100 },
    { id: 's2', order: 2, title: 'Filtered A', description: 'b', patient_count: 95 },
    { id: 's3', order: 3, title: 'Filtered B', description: 'c', patient_count: 60 },
    { id: 's4', order: 4, title: 'Tiny Final', description: 'd', patient_count: 7 },
  ]);

  assert.equal(steps[0].patient_count, 100);
  assert.equal(steps[0].suppressed, false);

  // s2 differs from s1 by 5, so s2 must be suppressed on the server (value nulled out).
  assert.equal(steps[1].suppressed, true);
  assert.equal(steps[1].patient_count, null);

  assert.equal(steps[2].patient_count, 60);
  assert.equal(steps[2].suppressed, false);

  // s4 is below 10, so it must be suppressed.
  assert.equal(steps[3].suppressed, true);
  assert.equal(steps[3].patient_count, null);

  // Verify no pair of remaining visible counts differs by 1..9.
  const visible = steps.filter((s) => !s.suppressed).map((s) => s.patient_count as number);
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      const diff = Math.abs(visible[i] - visible[j]);
      assert.equal(diff === 0 || diff >= 10, true);
    }
  }
});

test('buildQueryUrl encodes % units safely with URLSearchParams', () => {
  const url = buildQueryUrl('/api/query/lab', {
    code: '4548-4',
    op: 'gt',
    value: '5.7',
    units: '%',
  });
  assert.equal(url, '/api/query/lab?code=4548-4&op=gt&value=5.7&units=%25');
});

test('input validators reject blank or malformed parameters', () => {
  assert.ok(validateDiagnosisInput('   '));
  assert.equal(validateDiagnosisInput('44054006'), null);

  assert.ok(validateDrugInput(''));
  assert.equal(validateDrugInput('metformin'), null);

  assert.ok(validateLabInput({ code: '', op: 'gt', value: '5.7', units: '%' }));
  assert.ok(validateLabInput({ code: '4548-4', op: 'bad', value: '5.7', units: '%' }));
  assert.ok(validateLabInput({ code: '4548-4', op: 'gt', value: 'abc', units: '%' }));
  assert.ok(validateLabInput({ code: '4548-4', op: 'gt', value: '5.7', units: '' }));
  assert.equal(
    validateLabInput({ code: '4548-4', op: 'gt', value: '5.7', units: '%' }),
    null,
  );
});

test('parseUpstreamBaseUrl accepts valid http(s) URLs and rejects placeholders', () => {
  assert.equal(parseUpstreamBaseUrl(undefined), null);
  assert.equal(parseUpstreamBaseUrl(''), null);
  assert.equal(parseUpstreamBaseUrl('""'), null);
  assert.equal(parseUpstreamBaseUrl("''"), null);
  assert.equal(parseUpstreamBaseUrl('MY_CLINICAL_API_URL_PLACEHOLDER'), null);
  assert.equal(parseUpstreamBaseUrl('ftp://example.com'), null);
  assert.equal(parseUpstreamBaseUrl('http://127.0.0.1:8000/'), 'http://127.0.0.1:8000');
  assert.equal(
    parseUpstreamBaseUrl('"https://clinical.example.org/api///"'),
    'https://clinical.example.org/api',
  );
});
