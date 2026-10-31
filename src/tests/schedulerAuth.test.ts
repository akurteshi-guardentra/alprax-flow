import { describe, expect, it, vi } from 'vitest';
import { withSchedulerAuthorization } from '../../supabase/functions/_shared/scheduler-auth';

describe('scheduler privileged boundary', () => {
  const secret = 'private-test-scheduler-secret';
  it.each([
    [undefined, `Bearer ${secret}`], ['', `Bearer ${secret}`], ['  ', 'Bearer   '],
    [secret, undefined], [secret, 'Bearer public-anon-key'], [secret, 'Bearer service-role-key'],
    [secret, `Bearer prefix${secret}`], [secret, `Bearer ${secret}suffix`],
    [secret, `Bearer ${secret.slice(1)}`], [secret, `bearer ${secret}`],
    [secret, secret], [secret, `Bearer  ${secret}`],
  ])('rejects invalid credentials without privileged work (%#)', async (configured, header) => {
    const process = vi.fn();
    const request = new Request('https://scheduler.invalid', {
      method: 'POST', headers: header ? { Authorization: header } : {},
    });
    expect((await withSchedulerAuthorization(request, configured, process)).status).toBe(401);
    expect(process).not.toHaveBeenCalled();
  });
  it.each(['GET', 'PUT', 'DELETE'])('rejects %s before privileged work', async method => {
    const process = vi.fn();
    const request = new Request('https://scheduler.invalid', {
      method, headers: { Authorization: `Bearer ${secret}` },
    });
    expect((await withSchedulerAuthorization(request, secret, process)).status).toBe(405);
    expect(process).not.toHaveBeenCalled();
  });
  it('invokes privileged work exactly once for an exact credential', async () => {
    const result = new Response('processed');
    const process = vi.fn().mockResolvedValue(result);
    const request = new Request('https://scheduler.invalid', {
      method: 'POST', headers: { Authorization: `Bearer ${secret}` },
    });
    expect(await withSchedulerAuthorization(request, secret, process)).toBe(result);
    expect(process).toHaveBeenCalledTimes(1);
  });
});
