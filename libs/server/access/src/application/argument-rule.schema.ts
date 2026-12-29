import { z } from 'zod';
import { POLICY_EFFECTS } from '@agentgate/server-policy-engine';

export const policyEffectSchema = z.enum(POLICY_EFFECTS);

export { argumentRulesSchema, parseArgumentRules } from './argument-rules';
