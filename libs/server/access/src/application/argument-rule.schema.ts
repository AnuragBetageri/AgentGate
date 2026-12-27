import { z } from 'zod';
import { POLICY_EFFECTS, SQL_STATEMENTS, type ArgumentRule } from '@agentgate/server-policy-engine';

export const policyEffectSchema = z.enum(POLICY_EFFECTS);

export const argumentRuleSchema = z.discriminatedUnion('operator', [
  z.object({
    argument: z.string().min(1).max(100),
    operator: z.literal('ARG_EQUALS'),
    value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  }),
  z.object({
    argument: z.string().min(1).max(100),
    operator: z.literal('SQL_STATEMENT_IN'),
    value: z.array(z.enum(SQL_STATEMENTS)).min(1),
  }),
]);

export const argumentRulesSchema: z.ZodType<readonly ArgumentRule[]> = z.array(argumentRuleSchema);
