import type { ArgumentRule } from '@agentgate/server-policy-engine';
import { z } from 'zod';

const argument = z.string().min(1).max(100);
const scalar = z.union([z.string().max(2048), z.number(), z.boolean(), z.null()]);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const leaf = z.discriminatedUnion('operator', [
  z.object({ argument, operator: z.enum(['ARG_EQUALS', 'ARG_NOT_EQUALS']), value: scalar }),
  z.object({
    argument,
    operator: z.enum(['ARG_GT', 'ARG_GTE', 'ARG_LT', 'ARG_LTE']),
    value: z.number(),
  }),
  z.object({
    argument,
    operator: z.enum(['ARG_IN', 'ARG_NOT_IN']),
    value: z.array(scalar).min(1).max(32),
  }),
  z.object({
    argument,
    operator: z.literal('SQL_STATEMENT_IN'),
    value: z
      .array(
        z.enum([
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
        ]),
      )
      .min(1),
  }),
  z
    .object({ operator: z.literal('UTC_TIME_BETWEEN'), start: time, end: time })
    .refine(({ start, end }) => start !== end, 'UTC window start and end must differ'),
]);

function ruleSchema(depth: number): z.ZodType<ArgumentRule> {
  if (depth === 0) {
    return leaf;
  }
  const child = ruleSchema(depth - 1);
  return z.union([
    leaf,
    z.object({ operator: z.enum(['ALL', 'ANY']), rules: z.array(child).min(1).max(8) }),
    z.object({ operator: z.literal('NOT'), rule: child }),
  ]);
}

export const argumentRulesSchema = z.array(ruleSchema(4)).max(16);

export function parseArgumentRules(value: unknown): readonly ArgumentRule[] {
  return argumentRulesSchema.parse(typeof value === 'string' ? JSON.parse(value) : value);
}
