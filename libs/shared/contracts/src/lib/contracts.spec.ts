import { ApiErrorSchema } from './api-error';

describe('ApiErrorSchema', () => {
  it('accepts a stable API error response', () => {
    expect(
      ApiErrorSchema.parse({
        code: 'APPROVAL_REQUIRED',
        message: 'Approval is required.',
        correlationId: 'request-123',
      }),
    ).toEqual({
      code: 'APPROVAL_REQUIRED',
      message: 'Approval is required.',
      correlationId: 'request-123',
    });
  });

  it('rejects empty codes and unexpected response fields', () => {
    expect(
      ApiErrorSchema.safeParse({
        code: '',
        message: 'Rejected',
        debug: 'internal detail',
      }).success,
    ).toBe(false);
  });
});
