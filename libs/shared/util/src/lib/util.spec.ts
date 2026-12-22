import { assertNever } from './primitives';

describe('assertNever', () => {
  it('throws when control flow reaches an unhandled value', () => {
    expect(() => assertNever('unexpected' as never)).toThrow('Unreachable value');
  });
});
