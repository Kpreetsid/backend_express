import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAutomaticStartFields, getWorkOrderExecutionSource } from './workOrderExecution.utils';

const fresh = { status: 'Open' };

test('starts on an actual SOP answer, including zero and false', () => {
  for (const reading of [0, false, 'Pass']) {
    const patch = { procedure_entries: [{ procedure_id: 'inspection', responses: { reading } }] };
    assert.equal(getWorkOrderExecutionSource(fresh, patch, patch), 'procedure');
  }
});

test('ignores template attachment, empty answers, and unchanged SOP responses', () => {
  const template = { procedure_id: 'inspection', responses: {} };
  assert.equal(getWorkOrderExecutionSource(fresh, { procedure_entries: [template] }, { procedure_ids: ['inspection'] }), undefined);
  const blanks = { procedure_entries: [{ ...template, responses: { notes: ' ', readings: [], reset: null } }] };
  assert.equal(getWorkOrderExecutionSource(fresh, blanks, blanks), undefined);

  const saved = { procedure_entries: [{ ...template, responses: { reading: 0, notes: 'Replaced seal' } }] };
  const replay = { procedure_entries: [{ ...template, responses: { notes: 'Replaced seal', reading: 0 } }] };
  assert.equal(getWorkOrderExecutionSource(saved, replay, replay), undefined);
});

test('recognizes logged labor, elapsed timing, and task progress', () => {
  const labor = { labor_entries: [{ user_id: 'person', hours: 1.5 }] };
  assert.equal(getWorkOrderExecutionSource(fresh, labor, labor), 'labor');
  assert.equal(getWorkOrderExecutionSource(labor, labor, labor), undefined);
  assert.equal(getWorkOrderExecutionSource(labor, { labor_entries: [] }, { labor_entries: [] }), undefined);

  const timing = { actual_start_date: '2026-12-07T04:30:00.000Z' };
  assert.equal(getWorkOrderExecutionSource(fresh, timing, timing), 'timing');
  assert.equal(getWorkOrderExecutionSource({ actual_start_date: new Date(timing.actual_start_date) }, timing, timing), undefined);
  assert.equal(getWorkOrderExecutionSource(fresh, { actual_time: 2 }, { actual_time: null }), undefined);

  const before = { tasks: [{ title: 'Check seals', status: 'Open' }] };
  const after = { tasks: [{ ...before.tasks[0], status: 'Completed', completed: true }] };
  assert.equal(getWorkOrderExecutionSource(before, after, after), 'task');
  assert.equal(getWorkOrderExecutionSource(fresh, before, before), undefined);
});

test('starts for new parts captured through the work log or changed actual usage, including zero', () => {
  const planned = { parts: [{ part_id: 'seal', estimatedQuantity: 1, actualQuantity: null }] };
  assert.equal(getWorkOrderExecutionSource(fresh, planned, planned, true), 'parts');
  assert.equal(getWorkOrderExecutionSource(fresh, planned, planned), undefined);
  assert.equal(getWorkOrderExecutionSource(planned, planned, planned, true), undefined);
  assert.equal(getWorkOrderExecutionSource(planned, { parts: [] }, { parts: [] }, true), undefined);

  const usage = { parts: [{ ...planned.parts[0], actualQuantity: 0 }] };
  assert.equal(getWorkOrderExecutionSource(planned, usage, usage), 'parts');
});

test('picks a start time without overriding a recorded start or inventing one after an earlier finish', () => {
  const now = new Date('2026-12-07T10:00:00.000Z');
  const started = getAutomaticStartFields(fresh, now);
  assert.equal(started.status, 'In-Progress');
  assert.equal(started.actual_start_date, now);
  const actualStart = '2026-12-07T08:00:00.000Z';
  assert.equal(getAutomaticStartFields({ actual_start_date: actualStart }, now).actual_start_date, actualStart);
  assert.equal(getAutomaticStartFields({ actual_end_date: '2026-12-07T09:55:00.000Z' }, now).actual_start_date, null);
});
