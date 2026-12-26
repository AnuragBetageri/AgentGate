import { assertReadOnlyQuery } from './postgres-mcp-server';

describe('assertReadOnlyQuery', () => {
  it('accepts a single SELECT statement', () => {
    expect(() => assertReadOnlyQuery('SELECT id FROM users')).not.toThrow();
  });

  it.each([
    'DELETE FROM users',
    'WITH removed AS (DELETE FROM users RETURNING id) SELECT id FROM removed',
    'SELECT 1; DELETE FROM users',
    '-- comment\nSELECT id FROM users',
  ])('rejects statements outside the read-only subset: %s', (sql) => {
    expect(() => assertReadOnlyQuery(sql)).toThrow('Only a single SELECT statement is allowed');
  });
});
