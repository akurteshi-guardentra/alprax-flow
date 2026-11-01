import { describe, expect, it } from 'vitest';
import { createAssurancePolicyCandidate } from '@/lib/auth/assurance-policy';

const policy = { ordinary: 'aal1', sensitive: 'aal2' };
const evidence = (ownerId = 'owner-A', sessionId = 'session-A', currentLevel: unknown = 'aal2') => ({ ownerId, sessionId, currentLevel });

describe('pure uninstalled assurance policy candidate', () => {
  it.each([undefined, null, false, [], {}, { sensitive: 'verified' }])('denies missing or malformed policy %j', input => {
    const candidate = createAssurancePolicyCandidate(input); const lease = candidate.beginVerification('owner-A', 'session-A');
    candidate.completeVerification(lease, evidence());
    expect(candidate.evaluate(lease, 'sensitive')).toMatchObject({ assuranceSatisfied: false, reason: 'unknown-policy' });
  });
  it.each([undefined, null, '', 'aal3', 'AAL2', true, { aal: 'aal2' }])('denies unknown assurance %j', value => {
    const candidate = createAssurancePolicyCandidate(policy); const lease = candidate.beginVerification('owner-A', 'session-A');
    expect(candidate.completeVerification(lease, { ...evidence(), currentLevel: value })).toBe(false);
    expect(candidate.evaluate(lease, 'sensitive')).toMatchObject({ assuranceSatisfied: false, reason: 'unknown-assurance' });
  });
  it('uses current assurance, never enrolled factors, nextLevel or custom verification', () => {
    const candidate = createAssurancePolicyCandidate(policy); const lease = candidate.beginVerification('owner-A', 'session-A');
    candidate.completeVerification(lease, { ...evidence('owner-A', 'session-A', 'aal1'), factors: [{ status: 'verified' }], nextLevel: 'aal2', verified: true });
    expect(candidate.evaluate(lease, 'sensitive').reason).toBe('insufficient-assurance');
    expect(candidate.evaluate(lease, 'ordinary').assuranceSatisfied).toBe(true);
  });
  it('reports only assurance satisfaction, never ownership or authorization', () => {
    const candidate = createAssurancePolicyCandidate(policy); const lease = candidate.beginVerification('owner-A', 'session-A');
    candidate.completeVerification(lease, evidence());
    expect(candidate.evaluate(lease, 'sensitive')).toEqual({ assuranceSatisfied: true, reason: 'satisfied', currentLevel: 'aal2', requiredLevel: 'aal2', ownership: 'not-evaluated', authorization: 'not-evaluated' });
    expect(candidate.evaluate(lease, 'unclassified').assuranceSatisfied).toBe(false);
  });
  it('denies inherited/action-accessor properties without invoking getters', () => {
    let reads = 0;
    const inherited = Object.create({ sensitive: 'aal1' });
    Object.defineProperty(inherited, 'accessor', { get() { reads++; return 'aal1'; } });
    const candidate = createAssurancePolicyCandidate(inherited); const lease = candidate.beginVerification('owner-A', 'session-A');
    candidate.completeVerification(lease, evidence());
    for (const action of ['sensitive', 'accessor', 'constructor', 'toString']) expect(candidate.evaluate(lease, action).reason).toBe('unknown-policy');
    expect(reads).toBe(0);
  });
  it('copies policy and evidence; a replacement candidate requires fresh instance-bound evidence', () => {
    const mutablePolicy = { sensitive: 'aal2' }; const mutableEvidence = evidence('owner-A', 'session-A', 'aal1');
    const candidate = createAssurancePolicyCandidate(mutablePolicy); const lease = candidate.beginVerification('owner-A', 'session-A');
    candidate.completeVerification(lease, mutableEvidence); mutablePolicy.sensitive = 'aal1'; mutableEvidence.currentLevel = 'aal2';
    expect(candidate.evaluate(lease, 'sensitive').reason).toBe('insufficient-assurance');
    const replacement = createAssurancePolicyCandidate(mutablePolicy); const fresh = replacement.beginVerification('owner-A', 'session-A');
    expect(replacement.completeVerification(lease, evidence())).toBe(false); expect(replacement.evaluate(fresh, 'sensitive').reason).toBe('unknown-assurance');
  });
  it('invalidates owner ABA and rejects late evidence without changing the new result', () => {
    const candidate = createAssurancePolicyCandidate(policy); const first = candidate.beginVerification('owner-A', 'session-A');
    candidate.completeVerification(first, evidence()); candidate.beginVerification('owner-B', 'session-B');
    const latest = candidate.beginVerification('owner-A', 'session-A');
    expect(latest?.generation).toBeGreaterThan(first!.generation);
    expect(candidate.completeVerification(first, evidence())).toBe(false);
    expect(candidate.evaluate(first, 'sensitive').reason).toBe('stale-session');
    expect(candidate.evaluate(latest, 'sensitive').reason).toBe('unknown-assurance');
    candidate.completeVerification(latest, evidence()); expect(candidate.evaluate(latest, 'sensitive').assuranceSatisfied).toBe(true);
  });
  it('clears evidence before same-session refresh, and logout rejects retained leases', () => {
    const candidate = createAssurancePolicyCandidate(policy); const first = candidate.beginVerification('owner-A', 'session-A'); candidate.completeVerification(first, evidence());
    const refreshed = candidate.beginVerification('owner-A', 'session-A');
    expect(candidate.evaluate(refreshed, 'sensitive').reason).toBe('unknown-assurance'); expect(candidate.evaluate(first, 'sensitive').reason).toBe('stale-session');
    candidate.invalidate(); expect(candidate.completeVerification(refreshed, evidence())).toBe(false); expect(candidate.evaluate(refreshed, 'sensitive').reason).toBe('stale-session');
  });
  it.each([evidence('owner-B'), evidence('owner-A', 'session-B'), null])('rejects mismatched or failed verification and consumes the attempt', result => {
    const candidate = createAssurancePolicyCandidate(policy); const lease = candidate.beginVerification('owner-A', 'session-A');
    expect(candidate.completeVerification(lease, result)).toBe(false); expect(candidate.completeVerification(lease, evidence())).toBe(false);
    expect(candidate.evaluate(lease, 'sensitive').assuranceSatisfied).toBe(false);
  });
  it('does not accept inherited evidence or invoke assurance getters', () => {
    const candidate = createAssurancePolicyCandidate(policy); let reads = 0;
    const inherited = Object.create(evidence());
    const first = candidate.beginVerification('owner-A', 'session-A'); expect(candidate.completeVerification(first, inherited)).toBe(false);
    const second = candidate.beginVerification('owner-A', 'session-A');
    const accessor = { ownerId: 'owner-A', sessionId: 'session-A', get currentLevel() { reads++; return 'aal2'; } };
    expect(candidate.completeVerification(second, accessor)).toBe(false); expect(reads).toBe(0);
    expect(candidate.evaluate(second, 'sensitive').assuranceSatisfied).toBe(false);
  });
  it('rejects a forged same-shaped lease and duplicate completions', () => {
    const candidate = createAssurancePolicyCandidate(policy); const lease = candidate.beginVerification('owner-A', 'session-A');
    expect(candidate.completeVerification({ ...lease! }, evidence())).toBe(false);
    expect(candidate.completeVerification(lease, evidence())).toBe(true); expect(candidate.completeVerification(lease, evidence('owner-A', 'session-A', 'aal1'))).toBe(false);
    expect(candidate.evaluate(lease, 'sensitive').assuranceSatisfied).toBe(true);
    expect(Object.isFrozen(lease)).toBe(true); expect(Object.isFrozen(candidate.evaluate(lease, 'sensitive'))).toBe(true);
  });
  it.each([['', 'session-A'], ['owner-A', null], [' owner-A', 'session-A']])('invalid identity %j clears existing assurance', (owner, session) => {
    const candidate = createAssurancePolicyCandidate(policy); const previous = candidate.beginVerification('owner-A', 'session-A'); candidate.completeVerification(previous, evidence());
    expect(candidate.beginVerification(owner, session)).toBeNull(); expect(candidate.evaluate(previous, 'sensitive').reason).toBe('stale-session');
  });
});
