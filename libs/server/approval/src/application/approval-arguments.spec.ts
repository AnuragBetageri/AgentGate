import { hashToolArguments } from './approval-arguments';

describe('hashToolArguments', () => {
  it('hashes equivalent JSON objects independently of property order', () => {
    expect(hashToolArguments({ sql: 'DELETE', options: { b: 2, a: 1 } })).toBe(
      hashToolArguments({ options: { a: 1, b: 2 }, sql: 'DELETE' }),
    );
  });

  it('preserves array order and rejects non-JSON values', () => {
    expect(hashToolArguments({ values: [1, 2] })).not.toBe(hashToolArguments({ values: [2, 1] }));
    expect(() => hashToolArguments({ value: undefined })).toThrow(
      'Tool arguments must contain only JSON values',
    );
  });
});
