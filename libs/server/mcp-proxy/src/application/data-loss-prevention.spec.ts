import { containsOutboundSecret, maskToolResult } from './data-loss-prevention';

describe('gateway DLP', () => {
  const fakeToken = `ghp_${'x'.repeat(36)}`;

  it('detects credentials in nested outbound data without blocking ordinary PII', () => {
    expect(containsOutboundSecret({ records: [{ note: `token: ${fakeToken}` }] })).toBe(true);
    expect(containsOutboundSecret({ config: { api_key: 'example-placeholder' } })).toBe(true);
    expect(containsOutboundSecret({ contact: 'example@example.test' })).toBe(false);
  });

  it('masks text and structured values while preserving unrelated data', () => {
    expect(
      maskToolResult({
        content: [{ type: 'text', text: `example@example.test ${fakeToken} 4111 1111 1111 1111` }],
        structuredContent: { items: [{ password: 'test-password', active: true, count: 3 }] },
      }),
    ).toEqual({
      content: [{ type: 'text', text: '[REDACTED EMAIL] [REDACTED SECRET] [REDACTED CARD]' }],
      structuredContent: { items: [{ password: '[REDACTED SECRET]', active: true, count: 3 }] },
    });
  });
});
