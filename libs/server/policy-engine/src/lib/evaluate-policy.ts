export type PolicyEffect = 'ALLOW' | 'DENY' | 'APPROVAL_REQUIRED';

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

const DESTRUCTIVE_SQL = new Set([
  'ALTER',
  'COPY',
  'DELETE',
  'DROP',
  'GRANT',
  'INSERT',
  'REVOKE',
  'TRUNCATE',
  'UPDATE',
]);

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const depths = input.roleDepths ?? Object.fromEntries(input.roles.map((role) => [role, 0]));
  const matching = input.permissions.flatMap((permission) => {
    const depth = depths[permission.role];
    if (
      depth === undefined ||
      !matchesTool(permission.toolPattern, input.toolName) ||
      !(permission.rules ?? []).every((rule) => matchesRule(rule, input.arguments))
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

function matchesRule(rule: ArgumentRule, arguments_: Readonly<Record<string, unknown>>): boolean {
  const value = arguments_[rule.argument];
  if (rule.operator === 'ARG_EQUALS') {
    return value === rule.value;
  }
  if (!Array.isArray(rule.value) || !rule.value.every((entry) => typeof entry === 'string')) {
    throw new TypeError(`Invalid SQL statement rule for argument "${rule.argument}"`);
  }
  return matchesSqlStatement(value, rule.value);
}

function matchesSqlStatement(value: unknown, statements: readonly string[]): boolean {
  if (typeof value !== 'string') {
    return statements.some((statement) => DESTRUCTIVE_SQL.has(statement.toUpperCase()));
  }

  const sql = removeLeadingComments(value).trimStart();
  const firstWord = /^([a-z]+)/i.exec(sql)?.[1]?.toUpperCase();
  const normalizedStatements = statements.map((statement) => statement.toUpperCase());
  const uncommentedSql = removeSqlComments(sql).trim();
  const firstSeparator = uncommentedSql.indexOf(';');
  const hasMultipleStatements =
    firstSeparator !== -1 && uncommentedSql.slice(firstSeparator + 1).trim().length > 0;
  if (!hasMultipleStatements && firstWord && normalizedStatements.includes(firstWord)) {
    return true;
  }

  if (hasMultipleStatements) {
    return normalizedStatements.some(
      (statement) =>
        DESTRUCTIVE_SQL.has(statement) &&
        new RegExp(`\\b${statement}\\b`, 'i').test(uncommentedSql),
    );
  }

  if (firstWord === 'WITH') {
    const containsDestructiveStatement = [...DESTRUCTIVE_SQL].some((statement) =>
      new RegExp(`\\b${statement}\\b`, 'i').test(uncommentedSql),
    );
    if (containsDestructiveStatement) {
      return normalizedStatements.some(
        (statement) =>
          DESTRUCTIVE_SQL.has(statement) &&
          new RegExp(`\\b${statement}\\b`, 'i').test(uncommentedSql),
      );
    }
    return normalizedStatements.includes('SELECT') && /\bSELECT\b/i.test(uncommentedSql);
  }

  return false;
}

function removeLeadingComments(sql: string): string {
  let remaining = sql;
  while (true) {
    const trimmed = remaining.trimStart();
    if (trimmed.startsWith('--')) {
      const newline = trimmed.indexOf('\n');
      remaining = newline === -1 ? '' : trimmed.slice(newline + 1);
      continue;
    }
    if (trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/', 2);
      remaining = end === -1 ? '' : trimmed.slice(end + 2);
      continue;
    }
    return trimmed;
  }
}

function removeSqlComments(sql: string): string {
  return sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
}
