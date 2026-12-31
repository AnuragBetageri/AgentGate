const comparisons: Record<string, string> = {
  ARG_EQUALS: '=',
  ARG_NOT_EQUALS: '≠',
  ARG_GT: '>',
  ARG_GTE: '≥',
  ARG_LT: '<',
  ARG_LTE: '≤',
};

/** Short, human-readable summary of a policy argument rule (see the policy engine's ArgumentRule). */
export function describeRule(rule: unknown): string {
  if (!isRecord(rule)) {
    return JSON.stringify(rule);
  }
  const { operator, argument, value } = rule;
  const comparison = typeof operator === 'string' ? comparisons[operator] : undefined;

  if (comparison && typeof argument === 'string') {
    return `${argument} ${comparison} ${JSON.stringify(value)}`;
  }
  if ((operator === 'ARG_IN' || operator === 'ARG_NOT_IN') && Array.isArray(value)) {
    const values = value.map((item) => JSON.stringify(item)).join(', ');
    return `${String(argument)} ${operator === 'ARG_IN' ? 'in' : 'not in'} ${values}`;
  }
  if (operator === 'SQL_STATEMENT_IN' && Array.isArray(value)) {
    return `${String(argument)}: ${value.join(', ')} only`;
  }
  if (operator === 'UTC_TIME_BETWEEN') {
    return `${String(rule['start'])}–${String(rule['end'])} UTC`;
  }
  if ((operator === 'ALL' || operator === 'ANY') && Array.isArray(rule['rules'])) {
    const label = operator === 'ALL' ? 'all of' : 'any of';
    return `${label} (${rule['rules'].map(describeRule).join('; ')})`;
  }
  if (operator === 'NOT' && 'rule' in rule) {
    return `not (${describeRule(rule['rule'])})`;
  }
  return JSON.stringify(rule);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
