import { isDeepStrictEqual } from 'node:util';

export type WorkOrderExecutionSource = 'procedure' | 'task' | 'labor' | 'timing' | 'parts' | 'comment' | 'evidence';

type CaptureFields = Record<string, any>;
const owns = (record: CaptureFields, key: string) => Object.prototype.hasOwnProperty.call(record, key);
const entries = (value: unknown): CaptureFields[] => Array.isArray(value) ? value : [];

function hasResponse(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== '';
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.some(hasResponse);
  return Boolean(value && typeof value === 'object' && Object.values(value).some(hasResponse));
}

function hasNewResponse(before: unknown, after: unknown): boolean {
  if (!after || typeof after !== 'object') return false;
  const previous = before && typeof before === 'object' ? before as CaptureFields : {};
  return Object.entries(after).some(([key, value]) => hasResponse(value) && !isDeepStrictEqual(value, previous[key]));
}

function quantity(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const normalized = Number(value);
  return Number.isFinite(normalized) && normalized >= 0 ? normalized : null;
}

function timestamp(value: unknown): number | null {
  if (!value || (typeof value !== 'string' && !(value instanceof Date))) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

const laborValues = (entry: CaptureFields) => [
  String(entry.user_id || ''), String(entry.vendor_name || '').trim(), timestamp(entry.work_date),
  quantity(entry.hours), quantity(entry.labor_cost), String(entry.notes || '').trim()
];

export function getWorkOrderExecutionSource(
  previous: CaptureFields,
  next: CaptureFields,
  patch: CaptureFields,
  trackPlannedParts = false
): WorkOrderExecutionSource | undefined {
  if (owns(patch, 'procedure_entries')) {
    const before = new Map(entries(previous.procedure_entries).map(entry => [String(entry.procedure_id), entry.responses]));
    if (entries(next.procedure_entries).some(entry => hasNewResponse(before.get(String(entry.procedure_id)), entry.responses))) {
      return 'procedure';
    }
  }

  if (owns(patch, 'sop_form_data') && hasNewResponse(previous.sop_form_data, next.sop_form_data)) return 'procedure';

  if (owns(patch, 'tasks')) {
    const before = entries(previous.tasks);
    if (entries(next.tasks).some((task, index) => {
      const prior = before[index];
      return (task.completed === true && prior?.completed !== true)
        || (['In-Progress', 'On-Hold', 'Completed'].includes(task.status) && task.status !== prior?.status);
    })) return 'task';
  }

  if (owns(patch, 'labor_entries')) {
    const before = entries(previous.labor_entries).map(laborValues);
    if (entries(next.labor_entries).some((entry, index) => !isDeepStrictEqual(laborValues(entry), before[index]))) return 'labor';
  }

  const changedDate = ['actual_start_date', 'actual_end_date'].some(field =>
    owns(patch, field) && timestamp(next[field]) !== null && timestamp(next[field]) !== timestamp(previous[field]));
  const recordedHours = quantity(patch.actual_time);
  if (changedDate || (owns(patch, 'actual_time') && recordedHours !== null && recordedHours !== quantity(previous.actual_time))) {
    return 'timing';
  }

  if (owns(patch, 'parts')) {
    const partId = (part: CaptureFields) => String(part.part_id || part.id || part._id || '');
    const before = new Map(entries(previous.parts).map(part => [partId(part), part]));
    if (entries(next.parts).some(part => {
      const prior = before.get(partId(part));
      const actual = quantity(part.actualQuantity);
      return (actual !== null && actual !== quantity(prior?.actualQuantity))
        || (trackPlannedParts && (!prior || quantity(part.estimatedQuantity) !== quantity(prior.estimatedQuantity)));
    })) return 'parts';
  }

  return undefined;
}

export function getAutomaticStartFields(order: CaptureFields, now: Date) {
  const end = timestamp(order.actual_end_date);
  return {
    status: 'In-Progress',
    actual_start_date: order.actual_start_date || (end === null || end >= now.getTime() ? now : null),
    completed_at: null,
    completed_by: null,
    block_reason: null
  };
}
