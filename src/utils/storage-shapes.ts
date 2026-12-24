export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export interface StoredEnvelope {
  data: unknown;
  timestamp: number;
  expiry?: number;
}

export function isStoredEnvelope(value: unknown): value is StoredEnvelope {
  return isRecord(value) && Object.prototype.hasOwnProperty.call(value, 'data') &&
    isTimestamp(value.timestamp) && (value.expiry === undefined || isTimestamp(value.expiry));
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}
