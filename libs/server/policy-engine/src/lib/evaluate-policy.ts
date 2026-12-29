import { Parser, type AST } from 'node-sql-parser';

export const POLICY_EFFECTS = ['ALLOW', 'DENY', 'APPROVAL_REQUIRED'] as const;
export type PolicyEffect = (typeof POLICY_EFFECTS)[number];

export const SQL_STATEMENTS = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'TRUNCATE',
  'ALTER',
  'COPY',
  'GRANT',
  'REVOKE',
] as const;
export type SqlStatement = (typeof SQL_STATEMENTS)[number];

export const DESTRUCTIVE_SQL_STATEMENTS = SQL_STATEMENTS.filter(
  (statement): statement is Exclude<SqlStatement, 'SELECT'> => statement !== 'SELECT',
);
const DESTRUCTIVE_SQL = new Set<string>(DESTRUCTIVE_SQL_STATEMENTS);
const SQL_PARSER = new Parser();

type Scalar = string | number | boolean | null;

export type ArgumentRule =
  | {
      readonly argument: string;
      readonly operator: 'ARG_EQUALS';
      readonly value: unknown;
    }
  | {
      readonly argument: string;
      readonly operator: 'SQL_STATEMENT_IN';
      readonly value: readonly string[];
    }
  | {
      readonly argument: string;
      readonly operator: 'ARG_NOT_EQUALS' | 'ARG_GT' | 'ARG_GTE' | 'ARG_LT' | 'ARG_LTE';
      readonly value: Scalar;
    }
  | {
      readonly argument: string;
      readonly operator: 'ARG_IN' | 'ARG_NOT_IN';
      readonly value: readonly Scalar[];
    }
  | {
      readonly operator: 'UTC_TIME_BETWEEN';
      readonly start: string;
      readonly end: string;
    }
  | {
      readonly operator: 'ALL' | 'ANY';
      readonly rules: readonly ArgumentRule[];
    }
  | {
      readonly operator: 'NOT';
      readonly rule: ArgumentRule;
    };

export interface PolicyPermission {
  readonly role: string;
  readonly toolPattern: string;
  readonly effect: PolicyEffect;
  readonly rules?: readonly ArgumentRule[];
  readonly approverRole?: string;
  readonly reason?: string;
}

export interface PolicyInput {
  readonly roles: readonly string[];
  readonly roleDepths?: Readonly<Record<string, number>>;
  readonly toolName: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly now?: Date;
  readonly permissions: readonly PolicyPermission[];
}

export interface PolicyDecision {
  readonly effect: PolicyEffect;
  readonly reason: string;
  readonly role?: string;
  readonly approverRole?: string;
}

export interface ToolVisibilityInput {
  readonly roles: readonly string[];
  readonly roleDepths?: Readonly<Record<string, number>>;
  readonly toolName: string;
  readonly permissions: readonly PolicyPermission[];
}

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const now = input.now ?? new Date();
  const depths = input.roleDepths ?? Object.fromEntries(input.roles.map((role) => [role, 0]));
  const matching = input.permissions.flatMap((permission) => {
    const depth = depths[permission.role];
    if (
      depth === undefined ||
      !matchesTool(permission.toolPattern, input.toolName) ||
      !(permission.rules ?? []).every(
        (rule) => matchesRule(rule, input.arguments, now, permission.effect) === true,
      )
    ) {
      return [];
    }
    return [{ permission, depth }];
  });

  if (matching.length === 0) {
    return {
      effect: 'DENY',
      reason: `No permission allows ${input.toolName}`,
    };
  }

  const mostSpecificDepth = Math.min(...matching.map(({ depth }) => depth));
  const applicable = matching.filter(({ depth }) => depth === mostSpecificDepth);
  const denial = applicable.find(({ permission }) => permission.effect === 'DENY');
  if (denial) {
    return {
      effect: 'DENY',
      role: denial.permission.role,
      reason: denial.permission.reason ?? `Denied by role ${denial.permission.role}`,
    };
  }

  const approval = applicable.find(({ permission }) => permission.effect === 'APPROVAL_REQUIRED');
  if (approval) {
    const { permission } = approval;
    return {
      effect: 'APPROVAL_REQUIRED',
      role: permission.role,
      ...(permission.approverRole === undefined ? {} : { approverRole: permission.approverRole }),
      reason:
        permission.reason ?? `Approval required for ${input.toolName} by role ${permission.role}`,
    };
  }

  const allowing = applicable.find(({ permission }) => permission.effect === 'ALLOW');
  if (!allowing) {
    throw new Error('Policy evaluation found a matching permission without a decision');
  }

  return {
    effect: 'ALLOW',
    role: allowing.permission.role,
    reason: allowing.permission.reason ?? `Allowed by role ${allowing.permission.role}`,
  };
}

export function isToolVisible(input: ToolVisibilityInput): boolean {
  const depths = input.roleDepths ?? Object.fromEntries(input.roles.map((role) => [role, 0]));
  const matching = input.permissions.flatMap((permission) => {
    const depth = depths[permission.role];
    if (depth === undefined || !matchesTool(permission.toolPattern, input.toolName)) {
      return [];
    }
    return [{ permission, depth }];
  });
  if (matching.length === 0) {
    return false;
  }

  const depthsInOrder = [...new Set(matching.map(({ depth }) => depth))].sort(
    (left, right) => left - right,
  );
  for (const depth of depthsInOrder) {
    const applicable = matching.filter((entry) => entry.depth === depth);
    if (
      applicable.some(
        ({ permission }) => permission.effect === 'DENY' && (permission.rules?.length ?? 0) === 0,
      )
    ) {
      return false;
    }
    if (applicable.some(({ permission }) => permission.effect !== 'DENY')) {
      return true;
    }
  }
  return false;
}

function matchesTool(pattern: string, toolName: string): boolean {
  const expression = new RegExp(
    `^${pattern
      .split('*')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  );
  return expression.test(toolName);
}

function matchesRule(
  rule: ArgumentRule,
  arguments_: Readonly<Record<string, unknown>>,
  now: Date,
  effect: PolicyEffect,
): boolean | undefined {
  if (rule.operator === 'NOT') {
    // Negation flips which direction is the safe default for undecidable input.
    const match = matchesRule(rule.rule, arguments_, now, effect === 'ALLOW' ? 'DENY' : 'ALLOW');
    return match === undefined ? undefined : !match;
  }
  if (rule.operator === 'ALL' || rule.operator === 'ANY') {
    const matches = rule.rules.map((child) => matchesRule(child, arguments_, now, effect));
    if (matches.includes(rule.operator === 'ANY')) {
      return rule.operator === 'ANY';
    }
    return matches.includes(undefined) ? undefined : rule.operator === 'ALL';
  }
  if (rule.operator === 'UTC_TIME_BETWEEN') {
    const current = now.toISOString().slice(11, 16);
    return rule.start < rule.end
      ? current >= rule.start && current < rule.end
      : current >= rule.start || current < rule.end;
  }
  if (!('argument' in rule)) {
    return undefined;
  }
  const value = arguments_[rule.argument];
  if (rule.operator === 'SQL_STATEMENT_IN') {
    const match = matchesSqlStatement(value, rule.value, effect);
    return typeof value === 'string' || match ? match : undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(arguments_, rule.argument) || !isScalar(value)) {
    return undefined;
  }
  if (rule.operator === 'ARG_EQUALS') {
    return isScalar(rule.value) && sameScalarType(value, rule.value)
      ? value === rule.value
      : undefined;
  }
  if (rule.operator === 'ARG_NOT_EQUALS') {
    return sameScalarType(value, rule.value) ? value !== rule.value : undefined;
  }
  if (rule.operator === 'ARG_IN' || rule.operator === 'ARG_NOT_IN') {
    const compatible = rule.value.some((candidate) => sameScalarType(candidate, value));
    return compatible ? rule.value.includes(value) === (rule.operator === 'ARG_IN') : undefined;
  }
  if (typeof value !== 'number' || typeof rule.value !== 'number') {
    return undefined;
  }
  if (rule.operator === 'ARG_GT') return value > rule.value;
  if (rule.operator === 'ARG_GTE') return value >= rule.value;
  if (rule.operator === 'ARG_LT') return value < rule.value;
  return value <= rule.value;
}

function isScalar(value: unknown): value is Scalar {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  );
}

function sameScalarType(left: Scalar, right: Scalar): boolean {
  return left === null || right === null ? left === right : typeof left === typeof right;
}

function matchesSqlStatement(
  value: unknown,
  statements: readonly string[],
  effect: PolicyEffect,
): boolean {
  const normalizedStatements = new Set(statements.map((statement) => statement.toUpperCase()));
  if (typeof value !== 'string') {
    if (effect === 'ALLOW') {
      return false;
    }
    return [...normalizedStatements].some((statement) => DESTRUCTIVE_SQL.has(statement));
  }

  let ast: AST | AST[];
  try {
    ast = SQL_PARSER.astify(value, { database: 'PostgreSQL' });
  } catch {
    if (effect === 'ALLOW') {
      return false;
    }
    // Fail closed for unparseable SQL (e.g., COPY, DO $$, EXPLAIN ANALYZE, or broken syntax)
    // whenever a DENY or APPROVAL_REQUIRED rule guards destructive statements.
    return [...normalizedStatements].some((statement) => DESTRUCTIVE_SQL.has(statement));
  }

  const parsedStatements = Array.isArray(ast) ? ast : [ast];
  if (parsedStatements.length === 0) {
    return false;
  }

  const statementTypes = parsedStatements.flatMap((statement) => collectStatementTypes(statement));
  if (effect === 'ALLOW') {
    return (
      parsedStatements.length === 1 &&
      statementTypes.length > 0 &&
      statementTypes.every((type) => normalizedStatements.has(type))
    );
  }
  return statementTypes.some((type) => normalizedStatements.has(type));
}

function collectStatementTypes(node: unknown): string[] {
  if (typeof node !== 'object' || node === null) {
    return [];
  }
  const record = node as Record<string, unknown>;
  const types: string[] = [];
  if (typeof record['type'] === 'string') {
    types.push(record['type'].toUpperCase());
  }
  const withClauses = record['with'];
  if (Array.isArray(withClauses)) {
    for (const clause of withClauses) {
      if (typeof clause === 'object' && clause !== null) {
        const stmt = (clause as Record<string, unknown>)['stmt'];
        if (typeof stmt === 'object' && stmt !== null) {
          const inner = (stmt as Record<string, unknown>)['ast'] ?? stmt;
          types.push(...collectStatementTypes(inner));
        }
      }
    }
  }
  return types;
}
