import { describeRule } from './describe-rule';

export interface PolicyLike {
  readonly role: string;
  readonly toolPattern: string;
  readonly effect: string;
  readonly approverRole?: string | null;
  readonly reason?: string | null;
  readonly rules?: readonly unknown[];
}

export type PolicyView<T extends PolicyLike> = T & {
  readonly effectLabel: string;
  readonly ruleSummaries: readonly string[];
};

const effectLabels: Record<string, string> = {
  ALLOW: 'Allow',
  DENY: 'Deny',
  APPROVAL_REQUIRED: 'Needs approval',
};

/** Adds display fields used by the policy lists (effect label and readable rules). */
export function toPolicyView<T extends PolicyLike>(policy: T): PolicyView<T> {
  return {
    ...policy,
    effectLabel: effectLabels[policy.effect] ?? policy.effect,
    ruleSummaries: (policy.rules ?? []).map(describeRule),
  };
}

/** Search text for filtering a policy list. */
export function policyText(policy: PolicyView<PolicyLike>): string {
  return [
    policy.role,
    policy.toolPattern,
    policy.effect,
    policy.effectLabel,
    policy.reason ?? '',
    policy.approverRole ?? '',
    ...policy.ruleSummaries,
  ].join(' ');
}
