import { describeRule } from './describe-rule';

describe('describeRule', () => {
  it('summarises argument comparisons', () => {
    expect(describeRule({ argument: 'env', operator: 'ARG_EQUALS', value: 'prod' })).toBe(
      'env = "prod"',
    );
    expect(describeRule({ argument: 'rows', operator: 'ARG_LTE', value: 100 })).toBe('rows ≤ 100');
    expect(describeRule({ argument: 'id', operator: 'ARG_NOT_EQUALS', value: null })).toBe(
      'id ≠ null',
    );
  });

  it('summarises set membership and SQL allowlists', () => {
    expect(
      describeRule({ argument: 'table', operator: 'ARG_IN', value: ['users', 'orders'] }),
    ).toBe('table in "users", "orders"');
    expect(describeRule({ argument: 'env', operator: 'ARG_NOT_IN', value: ['prod'] })).toBe(
      'env not in "prod"',
    );
    expect(
      describeRule({ argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['SELECT', 'SHOW'] }),
    ).toBe('sql: SELECT, SHOW only');
  });

  it('summarises time windows and nested groups', () => {
    expect(describeRule({ operator: 'UTC_TIME_BETWEEN', start: '09:00', end: '17:00' })).toBe(
      '09:00–17:00 UTC',
    );
    expect(
      describeRule({
        operator: 'ANY',
        rules: [
          { argument: 'env', operator: 'ARG_EQUALS', value: 'dev' },
          { operator: 'NOT', rule: { argument: 'rows', operator: 'ARG_GT', value: 10 } },
        ],
      }),
    ).toBe('any of (env = "dev"; not (rows > 10))');
  });

  it('falls back to JSON for rules it does not recognise', () => {
    expect(describeRule({ operator: 'FUTURE_RULE', limit: 3 })).toBe(
      '{"operator":"FUTURE_RULE","limit":3}',
    );
    expect(describeRule('oops')).toBe('"oops"');
  });
});
