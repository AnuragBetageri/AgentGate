import { evaluatePolicy, isToolVisible, type PolicyPermission } from './evaluate-policy';

const roleMatrix: readonly PolicyPermission[] = [
  { role: 'INTERN', toolPattern: 'github__get*', effect: 'ALLOW' },
  { role: 'INTERN', toolPattern: 'github__list*', effect: 'ALLOW' },
  { role: 'INTERN', toolPattern: 'github__search*', effect: 'ALLOW' },
  { role: 'INTERN', toolPattern: 'github__merge_pull_request', effect: 'DENY' },
  { role: 'INTERN', toolPattern: 'pgprod__*', effect: 'DENY' },
  {
    role: 'INTERN',
    toolPattern: 'pgstaging__query',
    effect: 'ALLOW',
    rules: [{ argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['SELECT'] }],
  },
  { role: 'INTERN', toolPattern: 'tickets__get*', effect: 'ALLOW' },
  { role: 'INTERN', toolPattern: 'tickets__comment*', effect: 'ALLOW' },
  { role: 'DEVELOPER', toolPattern: 'github__*pull_request*', effect: 'ALLOW' },
  {
    role: 'DEVELOPER',
    toolPattern: 'github__merge_pull_request',
    effect: 'ALLOW',
  },
  {
    role: 'DEVELOPER',
    toolPattern: 'github__merge_pull_request',
    effect: 'APPROVAL_REQUIRED',
    rules: [{ argument: 'base', operator: 'ARG_EQUALS', value: 'main' }],
    approverRole: 'LEAD_DEVELOPER',
  },
  {
    role: 'DBA',
    toolPattern: 'pgprod__query',
    effect: 'ALLOW',
    rules: [
      { argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['SELECT', 'INSERT', 'UPDATE'] },
    ],
  },
  {
    role: 'DBA',
    toolPattern: 'pgprod__query',
    effect: 'APPROVAL_REQUIRED',
    rules: [
      { argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['DELETE', 'DROP', 'TRUNCATE'] },
    ],
    approverRole: 'DBA',
  },
  { role: 'DEVELOPER', toolPattern: 'pgstaging__*', effect: 'ALLOW' },
  { role: 'DEVELOPER', toolPattern: 'tickets__*', effect: 'ALLOW' },
  { role: 'LEAD_DEVELOPER', toolPattern: 'github__*', effect: 'ALLOW' },
  { role: 'LEAD_DEVELOPER', toolPattern: 'pgstaging__*', effect: 'ALLOW' },
  {
    role: 'LEAD_DEVELOPER',
    toolPattern: 'pgprod__query',
    effect: 'ALLOW',
    rules: [{ argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['SELECT'] }],
  },
  { role: 'LEAD_DEVELOPER', toolPattern: 'tickets__*', effect: 'ALLOW' },
  { role: 'ENG_MANAGER', toolPattern: 'github__get*', effect: 'ALLOW' },
  { role: 'ENG_MANAGER', toolPattern: 'github__list*', effect: 'ALLOW' },
  { role: 'ENG_MANAGER', toolPattern: 'github__search*', effect: 'ALLOW' },
  { role: 'ENG_MANAGER', toolPattern: 'tickets__*', effect: 'ALLOW' },
  { role: 'DBA', toolPattern: 'pgstaging__*', effect: 'ALLOW' },
  { role: 'DBA', toolPattern: 'github__get*', effect: 'ALLOW' },
  { role: 'DBA', toolPattern: 'github__list*', effect: 'ALLOW' },
  { role: 'DBA', toolPattern: 'github__search*', effect: 'ALLOW' },
  { role: 'DBA', toolPattern: 'tickets__*', effect: 'ALLOW' },
  { role: 'SECURITY_ADMIN', toolPattern: 'github__get*', effect: 'ALLOW' },
  { role: 'SECURITY_ADMIN', toolPattern: 'github__list*', effect: 'ALLOW' },
  { role: 'SECURITY_ADMIN', toolPattern: 'github__search*', effect: 'ALLOW' },
  { role: 'SECURITY_ADMIN', toolPattern: 'tickets__get*', effect: 'ALLOW' },
];

describe('evaluatePolicy', () => {
  it.each([
    {
      name: 'allows an intern to read GitHub files',
      roles: ['INTERN'],
      toolName: 'github__get_file_contents',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'denies an intern from merging a pull request',
      roles: ['INTERN'],
      toolName: 'github__merge_pull_request',
      arguments: { base: 'feature' },
      effect: 'DENY',
    },
    {
      name: 'denies a developer from querying production',
      roles: ['INTERN', 'DEVELOPER'],
      roleDepths: { INTERN: 1, DEVELOPER: 0 },
      toolName: 'pgprod__query',
      arguments: { sql: 'SELECT 1' },
      effect: 'DENY',
    },
    {
      name: 'requires approval when a developer merges to main',
      roles: ['INTERN', 'DEVELOPER'],
      roleDepths: { INTERN: 1, DEVELOPER: 0 },
      toolName: 'github__merge_pull_request',
      arguments: { base: 'main' },
      effect: 'APPROVAL_REQUIRED',
      approverRole: 'LEAD_DEVELOPER',
    },
    {
      name: 'allows a developer to merge outside main',
      roles: ['INTERN', 'DEVELOPER'],
      roleDepths: { INTERN: 1, DEVELOPER: 0 },
      toolName: 'github__merge_pull_request',
      arguments: { base: 'feature' },
      effect: 'ALLOW',
    },
    {
      name: 'allows a developer to create pull requests',
      roles: ['INTERN', 'DEVELOPER'],
      roleDepths: { INTERN: 1, DEVELOPER: 0 },
      toolName: 'github__create_pull_request',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'allows a developer to update pull requests',
      roles: ['INTERN', 'DEVELOPER'],
      roleDepths: { INTERN: 1, DEVELOPER: 0 },
      toolName: 'github__update_pull_request',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'allows an intern to read staging data',
      roles: ['INTERN'],
      toolName: 'pgstaging__query',
      arguments: { sql: 'SELECT 1' },
      effect: 'ALLOW',
    },
    {
      name: 'denies an intern from writing to staging',
      roles: ['INTERN'],
      toolName: 'pgstaging__query',
      arguments: { sql: 'INSERT INTO users VALUES (1)' },
      effect: 'DENY',
    },
    {
      name: 'denies an intern multi-statement SQL beginning with SELECT',
      roles: ['INTERN'],
      toolName: 'pgstaging__query',
      arguments: { sql: 'SELECT 1; DELETE FROM users' },
      effect: 'DENY',
    },
    {
      name: 'allows an intern to comment on tickets',
      roles: ['INTERN'],
      toolName: 'tickets__comment_issue',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'allows a developer to write to staging',
      roles: ['INTERN', 'DEVELOPER'],
      roleDepths: { INTERN: 1, DEVELOPER: 0 },
      toolName: 'pgstaging__query',
      arguments: { sql: 'INSERT INTO users VALUES (1)' },
      effect: 'ALLOW',
    },
    {
      name: 'allows a developer to write tickets',
      roles: ['INTERN', 'DEVELOPER'],
      roleDepths: { INTERN: 1, DEVELOPER: 0 },
      toolName: 'tickets__update_issue',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'allows a DBA to read production data',
      roles: ['DBA'],
      toolName: 'pgprod__query',
      arguments: { sql: 'SELECT * FROM orders' },
      effect: 'ALLOW',
    },
    {
      name: 'requires DBA approval for destructive production SQL',
      roles: ['DBA'],
      toolName: 'pgprod__query',
      arguments: { sql: 'DELETE FROM orders' },
      effect: 'APPROVAL_REQUIRED',
      approverRole: 'DBA',
    },
    {
      name: 'requires approval when destructive SQL follows a read statement',
      roles: ['DBA'],
      toolName: 'pgprod__query',
      arguments: { sql: 'SELECT 1; DELETE FROM orders' },
      effect: 'APPROVAL_REQUIRED',
      approverRole: 'DBA',
    },
    {
      name: 'requires DBA approval for DROP',
      roles: ['DBA'],
      toolName: 'pgprod__query',
      arguments: { sql: 'DROP TABLE orders' },
      effect: 'APPROVAL_REQUIRED',
      approverRole: 'DBA',
    },
    {
      name: 'requires DBA approval for TRUNCATE',
      roles: ['DBA'],
      toolName: 'pgprod__query',
      arguments: { sql: 'TRUNCATE TABLE orders' },
      effect: 'APPROVAL_REQUIRED',
      approverRole: 'DBA',
    },
    {
      name: 'allows a DBA to update production data',
      roles: ['DBA'],
      toolName: 'pgprod__query',
      arguments: { sql: 'UPDATE orders SET status = $1' },
      effect: 'ALLOW',
    },
    {
      name: 'allows a lead developer to merge to main',
      roles: ['INTERN', 'DEVELOPER', 'LEAD_DEVELOPER'],
      roleDepths: { INTERN: 2, DEVELOPER: 1, LEAD_DEVELOPER: 0 },
      toolName: 'github__merge_pull_request',
      arguments: { base: 'main' },
      effect: 'ALLOW',
    },
    {
      name: 'allows a lead developer to read production data',
      roles: ['INTERN', 'DEVELOPER', 'LEAD_DEVELOPER'],
      roleDepths: { INTERN: 2, DEVELOPER: 1, LEAD_DEVELOPER: 0 },
      toolName: 'pgprod__query',
      arguments: { sql: 'SELECT 1' },
      effect: 'ALLOW',
    },
    {
      name: 'allows a lead developer to write tickets',
      roles: ['INTERN', 'DEVELOPER', 'LEAD_DEVELOPER'],
      roleDepths: { INTERN: 2, DEVELOPER: 1, LEAD_DEVELOPER: 0 },
      toolName: 'tickets__update_issue',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'allows a DBA to write to staging',
      roles: ['DBA'],
      toolName: 'pgstaging__query',
      arguments: { sql: 'UPDATE users SET name = $1' },
      effect: 'ALLOW',
    },
    {
      name: 'allows a DBA to read GitHub files',
      roles: ['DBA'],
      toolName: 'github__get_file_contents',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'denies an engineering manager production access',
      roles: ['ENG_MANAGER'],
      toolName: 'pgprod__query',
      arguments: { sql: 'SELECT 1' },
      effect: 'DENY',
    },
    {
      name: 'allows an engineering manager to read tickets',
      roles: ['ENG_MANAGER'],
      toolName: 'tickets__get_issue',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'allows an engineering manager to read GitHub',
      roles: ['ENG_MANAGER'],
      toolName: 'github__list_pull_requests',
      arguments: {},
      effect: 'ALLOW',
    },
    {
      name: 'denies a security admin production access',
      roles: ['SECURITY_ADMIN'],
      toolName: 'pgprod__query',
      arguments: { sql: 'SELECT 1' },
      effect: 'DENY',
    },
  ])('$name', ({ roles, roleDepths, toolName, arguments: args, effect, approverRole }) => {
    expect(
      evaluatePolicy({
        roles,
        roleDepths,
        toolName,
        arguments: args,
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect, ...(approverRole ? { approverRole } : {}) });
  });

  it('defaults to deny when no permission matches', () => {
    expect(
      evaluatePolicy({
        roles: ['INTERN'],
        toolName: 'tickets__delete',
        arguments: {},
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'DENY' });
  });

  it('lets a matching deny override an allow', () => {
    expect(
      evaluatePolicy({
        roles: ['INTERN', 'SECURITY_ADMIN'],
        toolName: 'github__get_file_contents',
        arguments: {},
        permissions: [
          { role: 'INTERN', toolPattern: 'github__*', effect: 'ALLOW' },
          { role: 'SECURITY_ADMIN', toolPattern: 'github__get_file_contents', effect: 'DENY' },
        ],
      }),
    ).toMatchObject({ effect: 'DENY' });
  });

  it('treats a destructive statement hidden behind a CTE as requiring approval', () => {
    expect(
      evaluatePolicy({
        roles: ['DBA'],
        toolName: 'pgprod__query',
        arguments: { sql: 'WITH old_orders AS (SELECT id FROM orders) DELETE FROM orders' },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'APPROVAL_REQUIRED', approverRole: 'DBA' });
  });

  it('allows a read-only common table expression', () => {
    expect(
      evaluatePolicy({
        roles: ['DBA'],
        toolName: 'pgprod__query',
        arguments: {
          sql: 'WITH recent_orders AS (SELECT id FROM orders) SELECT id FROM recent_orders',
        },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'ALLOW' });
  });

  it('keeps a conditionally allowed tool visible without bypassing call-time rules', () => {
    expect(
      isToolVisible({
        roles: ['DBA'],
        toolName: 'pgprod__query',
        permissions: roleMatrix,
      }),
    ).toBe(true);
    expect(
      evaluatePolicy({
        roles: ['DBA'],
        toolName: 'pgprod__query',
        arguments: { sql: 'DELETE FROM orders' },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'APPROVAL_REQUIRED' });
  });

  it('keeps a tool visible when an inherited allow can apply outside a conditional child deny', () => {
    expect(
      isToolVisible({
        roles: ['INTERN', 'DEVELOPER'],
        roleDepths: { DEVELOPER: 0, INTERN: 1 },
        toolName: 'tickets__delete',
        permissions: [
          {
            role: 'DEVELOPER',
            toolPattern: 'tickets__delete',
            effect: 'DENY',
            rules: [{ argument: 'confirmed', operator: 'ARG_EQUALS', value: true }],
          },
          { role: 'INTERN', toolPattern: 'tickets__*', effect: 'ALLOW' },
        ],
      }),
    ).toBe(true);
  });

  it('denies a missing or non-string SQL argument even when an ALLOW rule lists destructive statements', () => {
    const permissions: readonly PolicyPermission[] = [
      {
        role: 'WRITER',
        toolPattern: 'pgprod__query',
        effect: 'ALLOW',
        rules: [{ argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['UPDATE'] }],
      },
    ];

    expect(
      evaluatePolicy({
        roles: ['WRITER'],
        toolName: 'pgprod__query',
        arguments: {},
        permissions,
      }),
    ).toMatchObject({ effect: 'DENY' });

    expect(
      evaluatePolicy({
        roles: ['WRITER'],
        toolName: 'pgprod__query',
        arguments: { sql: 123 },
        permissions,
      }),
    ).toMatchObject({ effect: 'DENY' });
  });

  it('denies SQL comment tokens inside string literals hiding a second destructive statement', () => {
    expect(
      evaluatePolicy({
        roles: ['INTERN'],
        toolName: 'pgstaging__query',
        arguments: { sql: "SELECT '--'; DROP TABLE users" },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'DENY' });

    expect(
      evaluatePolicy({
        roles: ['DBA'],
        toolName: 'pgprod__query',
        arguments: { sql: "SELECT '--'; DROP TABLE users" },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'APPROVAL_REQUIRED', approverRole: 'DBA' });
  });

  it('allows a single SELECT whose string literal contains comment-like characters', () => {
    expect(
      evaluatePolicy({
        roles: ['INTERN'],
        toolName: 'pgstaging__query',
        arguments: { sql: "SELECT 'hello -- not a comment'" },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'ALLOW' });
  });

  it('denies multi-statement SQL even when every statement is SELECT', () => {
    expect(
      evaluatePolicy({
        roles: ['INTERN'],
        toolName: 'pgstaging__query',
        arguments: { sql: 'SELECT 1; SELECT 2' },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'DENY' });
  });

  it('fails closed on unparseable SQL syntax', () => {
    expect(
      evaluatePolicy({
        roles: ['INTERN'],
        toolName: 'pgstaging__query',
        arguments: { sql: 'DO $$ BEGIN PERFORM 1; END $$' },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'DENY' });

    expect(
      evaluatePolicy({
        roles: ['DBA'],
        toolName: 'pgprod__query',
        arguments: { sql: 'SELECT FROM (((broken' },
        permissions: roleMatrix,
      }),
    ).toMatchObject({ effect: 'APPROVAL_REQUIRED', approverRole: 'DBA' });
  });

  it('prevents unparseable destructive SQL (COPY, EXPLAIN ANALYZE, DO) from bypassing DENY/APPROVAL_REQUIRED over unconditional ALLOW', () => {
    const denyPermissions: readonly PolicyPermission[] = [
      { role: 'POWER_USER', toolPattern: 'pgprod__query', effect: 'ALLOW' },
      {
        role: 'POWER_USER',
        toolPattern: 'pgprod__query',
        effect: 'DENY',
        rules: [{ argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['COPY', 'DELETE'] }],
      },
    ];

    for (const sql of [
      'COPY users TO STDOUT',
      'EXPLAIN ANALYZE DELETE FROM users',
      'DO $$ BEGIN DELETE FROM users; END $$',
    ]) {
      expect(
        evaluatePolicy({
          roles: ['POWER_USER'],
          toolName: 'pgprod__query',
          arguments: { sql },
          permissions: denyPermissions,
        }),
      ).toMatchObject({ effect: 'DENY' });
    }
  });
});
describe('advanced policy conditions', () => {
  const policy = (args: Record<string, unknown>, time: string) =>
    evaluatePolicy({
      roles: ['DEVELOPER'],
      toolName: 'team__read',
      arguments: args,
      now: new Date(`2026-01-01T${time}:00Z`),
      permissions: [
        {
          role: 'DEVELOPER',
          toolPattern: 'team__read',
          effect: 'ALLOW',
          rules: [
            {
              operator: 'ALL',
              rules: [
                { operator: 'UTC_TIME_BETWEEN', start: '22:00', end: '03:00' },
                {
                  operator: 'NOT',
                  rule: { argument: 'format', operator: 'ARG_IN', value: ['raw'] },
                },
                {
                  operator: 'ANY',
                  rules: [
                    { argument: 'limit', operator: 'ARG_LTE', value: 10 },
                    { argument: 'mode', operator: 'ARG_EQUALS', value: 'preview' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }).effect;

  it('honors nested groups, midnight windows, and exclusive end times', () => {
    expect(policy({ format: 'summary', limit: 10 }, '22:00')).toBe('ALLOW');
    expect(policy({ format: 'summary', limit: 11, mode: 'preview' }, '02:59')).toBe('ALLOW');
    expect(policy({ format: 'summary', limit: 10 }, '03:00')).toBe('DENY');
    expect(policy({ format: 'raw', limit: 10 }, '02:59')).toBe('DENY');
  });

  it('does not turn absent or incompatible arguments into a negated allow', () => {
    expect(policy({ limit: 10 }, '22:00')).toBe('DENY');
    expect(policy({ format: 3, limit: 10 }, '22:00')).toBe('DENY');
  });
});
