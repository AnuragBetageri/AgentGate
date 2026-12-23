import { createHash } from 'node:crypto';

export function hashToolArguments(arguments_: Readonly<Record<string, unknown>>): string {
  return createHash('sha256').update(canonicalJson(arguments_)).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) {
      throw new TypeError('Tool arguments must contain only JSON values');
    }
    return encoded;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) {
      throw new TypeError('Tool arguments must contain only JSON values');
    }
    return encoded;
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Tool arguments must contain only JSON values');
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(',')}}`;
  }
  throw new TypeError('Tool arguments must contain only JSON values');
}
