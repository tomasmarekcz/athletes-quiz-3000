import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary } from '../src/summaries.js';

test('groups sports, uses a fallback, and sorts larger totals first', () => {
  const result = buildSummary([
    { sport: 'Tennis' },
    { sport: 'Football' },
    { sport: 'Football' },
    { sport: '' },
  ], 'sport', 'Other');

  assert.deepEqual(result, [
    { label: 'Football', count: 2 },
    { label: 'Other', count: 1 },
    { label: 'Tennis', count: 1 },
  ]);
});

test('groups countries independently from sports', () => {
  const result = buildSummary([
    { countryCode: 'CZE' },
    { countryCode: 'USA' },
    { countryCode: 'CZE' },
  ], 'countryCode', 'Unknown');

  assert.deepEqual(result, [
    { label: 'CZE', count: 2 },
    { label: 'USA', count: 1 },
  ]);
});
