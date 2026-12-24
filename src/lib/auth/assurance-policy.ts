/**
 * Pure, uninstalled MFA-policy candidate. No JWT verification, SDK calls, persistence,
 * factor enrollment, ownership checks or authorization is performed here.
 * Integrators must supply policy from a trusted authority and session evidence from
 * a verifier of the exact bearer. Shape validation and local leases do not establish trust.
 */
export type AssuranceLevel = 'aal1' | 'aal2';
export type AssuranceLease = Readonly<{ ownerId: string; sessionId: string; generation: number }>;
export type AssuranceDecision = Readonly<{
  assuranceSatisfied: boolean;
  reason: 'satisfied' | 'unknown-policy' | 'unknown-assurance' | 'insufficient-assurance' | 'stale-session';
  requiredLevel: AssuranceLevel | null;
  currentLevel: AssuranceLevel | null;
  ownership: 'not-evaluated';
  authorization: 'not-evaluated';
}>;

function level(value: unknown): AssuranceLevel | null {
  return value === 'aal1' || value === 'aal2' ? value : null;
}
function identity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function policySnapshot(value: unknown): ReadonlyMap<string, AssuranceLevel | null> {
  const rules = new Map<string, AssuranceLevel | null>();
  if (record(value)) {
    // Own data properties only: inherited names/accessor getters are not policy.
    for (const [action, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      rules.set(action, 'value' in descriptor ? level(descriptor.value) : null);
    }
  }
  return rules;
}
function decision(reason: AssuranceDecision['reason'], requiredLevel: AssuranceLevel | null, currentLevel: AssuranceLevel | null): AssuranceDecision {
  return Object.freeze({ assuranceSatisfied: reason === 'satisfied', reason, requiredLevel, currentLevel, ownership: 'not-evaluated', authorization: 'not-evaluated' });
}

/**
 * Policy is an immutable snapshot of action -> minimum AAL; no default action rules.
 * Caller mutation cannot change it. To apply a policy update, discard this candidate,
 * create a new one and begin fresh verification: old leases are instance-bound.
 * Every auth transition (including same-owner refresh/factor change/error) must call
 * beginVerification or invalidate before asynchronous verification starts. This pure
 * state holder does not observe auth events or cancel in-flight server operations.
 */
export function createAssurancePolicyCandidate(trustedPolicy: unknown) {
  const rules = policySnapshot(trustedPolicy);
  let generation = 0;
  let current: AssuranceLease | null = null;
  let currentLevel: AssuranceLevel | null = null;
  let pending = false;

  function invalidate() {
    generation += 1;
    current = null;
    currentLevel = null;
    pending = false;
  }

  return Object.freeze({
    invalidate,
    // Logout uses invalidate; refresh calls this even if owner/session IDs match.
    beginVerification(ownerId: unknown, sessionId: unknown): AssuranceLease | null {
      invalidate();
      if (!identity(ownerId) || !identity(sessionId)) return null;
      current = Object.freeze({ ownerId, sessionId, generation });
      pending = true;
      return current;
    },
    /**
     * One completion per lease. The caller must verify this evidence externally;
     * accepting its shape is not a statement about JWT validity or server assurance.
     * Enrollment, nextLevel and custom verified flags are intentionally ignored.
     */
    completeVerification(lease: AssuranceLease | null, externallyVerifiedEvidence: unknown): boolean {
      if (!lease || lease !== current || !pending) return false;
      pending = false;
      currentLevel = null;
      if (!record(externallyVerifiedEvidence)) return false;
      const fields = Object.getOwnPropertyDescriptors(externallyVerifiedEvidence);
      if (lease !== current || fields.ownerId?.value !== lease.ownerId || fields.sessionId?.value !== lease.sessionId) return false;
      currentLevel = level(fields.currentLevel?.value);
      return currentLevel !== null;
    },
    evaluate(lease: AssuranceLease | null, action: string): AssuranceDecision {
      if (!lease || lease !== current) return decision('stale-session', null, null);
      const required = rules.get(action) ?? null;
      if (!required) return decision('unknown-policy', null, currentLevel);
      if (!currentLevel) return decision('unknown-assurance', required, null);
      if (required === 'aal2' && currentLevel !== 'aal2') return decision('insufficient-assurance', required, currentLevel);
      return decision('satisfied', required, currentLevel);
    },
  });
}
