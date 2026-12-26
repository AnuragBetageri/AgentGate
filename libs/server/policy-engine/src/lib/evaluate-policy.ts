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

export const ARGUMENT_RULE_OPERATORS = ['ARG_EQUALS', 'SQL_STATEMENT_IN'] as const;
export type ArgumentRuleOperator = (typeof ARGUMENT_RULE_OPERATORS)[number];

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
  const depths = input.roleDepths ?? Object.fromEntries(input.roles.map((role) => [role, 0]));
  const matching = input.permissions.flatMap((permission) => {
    const depth = depths[permission.role];
    if (
      depth === undefined ||
      !matchesTool(permission.toolPattern, input.toolName) ||
      !(permission.rules ?? []).every((rule) =>
        matchesRule(rule, input.arguments, permission.effect),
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

type RuleMatcher = (rule: ArgumentRule, value: unknown, effect: PolicyEffect) => boolean;

const RULE_MATCHERS: Record<ArgumentRuleOperator, RuleMatcher> = {
  ARG_EQUALS: (rule, value) => value === rule.value,
  SQL_STATEMENT_IN: (rule, value, effect) => {
    if (!Array.isArray(rule.value) || !rule.value.every((entry) => typeof entry === 'string')) {
      throw new TypeError(`Invalid SQL statement rule for argument "${rule.argument}"`);
    }
    return matchesSqlStatement(value, rule.value, effect);
  },
};

function matchesRule(
  rule: ArgumentRule,
  arguments_: Readonly<Record<string, unknown>>,
  effect: PolicyEffect,
): boolean {
  const matcher = RULE_MATCHERS[rule.operator];
  return matcher(rule, arguments_[rule.argument], effect);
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
