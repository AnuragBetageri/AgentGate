import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const secrets =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g;
const credentialField =
  /^(?:password|secret|authorization|(?:access|api|refresh)[_-]?(?:key|token)|private[_-]?key)$/i;
const email = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const phone =
  /(?<!\w)(?:\+\d{1,3}[- ]?)?(?:\(\d{3}\)[- ]?|\d{3}[- ])\d{3}[- ]\d{4}(?!\w)|(?<!\w)\+[1-9]\d{9,14}\b/g;
const card = /\b(?:\d[ -]?){12,18}\d\b/g;

export function containsOutboundSecret(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.search(secrets) !== -1;
  }
  if (Array.isArray(value)) {
    return value.some(containsOutboundSecret);
  }
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.entries(value).some(
      ([key, entry]) =>
        (credentialField.test(key) && typeof entry === 'string' && entry.trim() !== '') ||
        containsOutboundSecret(key) ||
        containsOutboundSecret(entry),
    )
  );
}

export function maskToolResult(result: CallToolResult): CallToolResult {
  return CallToolResultSchema.parse(maskValue(result));
}

function maskValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return value
      .replace(secrets, '[REDACTED SECRET]')
      .replace(email, '[REDACTED EMAIL]')
      .replace(card, (candidate) => (validCardNumber(candidate) ? '[REDACTED CARD]' : candidate))
      .replace(phone, '[REDACTED PHONE]');
  }
  if (Array.isArray(value)) {
    return value.map(maskValue);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      maskValue(key),
      credentialField.test(key) && typeof entry === 'string' && entry.trim() !== ''
        ? '[REDACTED SECRET]'
        : maskValue(entry),
    ]),
  );
}

function validCardNumber(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, '');
  let sum = 0;
  for (let index = digits.length - 1; index >= 0; index--) {
    const digit = Number(digits[index]);
    const doubled = (digits.length - index) % 2 === 0 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0;
}
