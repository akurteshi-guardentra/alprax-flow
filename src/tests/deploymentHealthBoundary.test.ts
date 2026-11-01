import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deploymentHealthChecker } from '@/utils/deployment-health';

const fetchMock = vi.fn();
const getRegistration = vi.fn();
const navigation = vi.fn();
function storage() {
  const values = new Map<string, string>();
  return { getItem: vi.fn((key: string) => values.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { values.set(key, value); }), removeItem: vi.fn((key: string) => { values.delete(key); }) };
}
let local: ReturnType<typeof storage>;
let session: ReturnType<typeof storage>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers();
  local = storage(); session = storage();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration } });
  vi.stubGlobal('location', { protocol: 'https:', hostname: 'example.invalid' });
  vi.stubGlobal('isSecureContext', true);
  vi.spyOn(performance, 'getEntriesByType').mockImplementation(navigation);
  vi.spyOn(document, 'querySelector').mockReturnValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchMock.mockResolvedValue({ ok: true });
  getRegistration.mockResolvedValue({});
  navigation.mockReturnValue([{ fetchStart: 10, loadEventEnd: 1010 }]);
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('isolates overlapping reports and never mutates a returned report', async () => {
  const a = deferred<{ ok: boolean; status: number }>();
  const b = deferred<{ ok: boolean; status: number }>();
  fetchMock.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
  const first = deploymentHealthChecker.runHealthChecks();
  const second = deploymentHealthChecker.runHealthChecks();
  b.resolve({ ok: true, status: 200 });
  const secondReport = await second;
  const snapshot = JSON.stringify(secondReport);
  a.resolve({ ok: false, status: 503 });
  const firstReport = await first;
  expect(firstReport.overall).toBe('error'); expect(secondReport.overall).toBe('healthy');
  expect(firstReport.checks).toHaveLength(5); expect(secondReport.checks).toHaveLength(5);
  expect(firstReport.checks).not.toBe(secondReport.checks);
  expect(JSON.stringify(secondReport)).toBe(snapshot);
});

it.each([null, '', 'existing-value'])('preserves the previous storage value %j', async previous => {
  if (previous !== null) local.setItem('health_check_test', previous);
  const report = await deploymentHealthChecker.runHealthChecks();
  expect(local.getItem('health_check_test')).toBe(previous);
  expect(report.checks.find(check => check.name === 'localstorage')?.status).toBe('healthy');
});
it('restores storage when read-back fails', async () => {
  local.setItem('health_check_test', 'existing');
  local.getItem.mockImplementationOnce(() => 'existing').mockImplementationOnce(() => { throw new Error('read failure'); });
  const report = await deploymentHealthChecker.runHealthChecks();
  expect(local.getItem('health_check_test')).toBe('existing');
  expect(report.checks.find(check => check.name === 'localstorage')?.status).toBe('error');
});

describe('navigation timing', () => {
  it.each([[], [{ loadEventEnd: 0, fetchStart: 10 }], [{ loadEventEnd: 5, fetchStart: 10 }], [{ loadEventEnd: Infinity, fetchStart: 0 }], [{ loadEventEnd: 10, fetchStart: NaN }]].map(entries => ({ entries })))('does not claim healthy for incomplete timing %j', async ({ entries }) => {
    navigation.mockReturnValue(entries);
    const report = await deploymentHealthChecker.runHealthChecks();
    expect(report.checks.find(check => check.name === 'performance')?.status).toBe('warning');
  });
  it.each([[2000, 'healthy'], [3500, 'warning'], [6000, 'error']])('keeps completed duration %s classification', async (duration, status) => {
    navigation.mockReturnValue([{ fetchStart: 10, loadEventEnd: 10 + Number(duration) }]);
    const report = await deploymentHealthChecker.runHealthChecks();
    expect(report.checks.find(check => check.name === 'performance')?.status).toBe(status);
  });
});

it('keeps monitor ticks single-flight and resumes after completion', async () => {
  const pending = deferred<{ ok: boolean }>(); fetchMock.mockReturnValueOnce(pending.promise);
  const stop = deploymentHealthChecker.startContinuousMonitoring(100);
  await vi.advanceTimersByTimeAsync(500);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  pending.resolve({ ok: true }); await vi.advanceTimersByTimeAsync(0);
  expect(session.setItem).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(100);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  stop(); expect(vi.getTimerCount()).toBe(0);
});
it.each(['resolve', 'reject'])('ignores stopped monitor completion %s', async completion => {
  const pending = deferred<{ ok: boolean }>(); fetchMock.mockReturnValueOnce(pending.promise);
  const stop = deploymentHealthChecker.startContinuousMonitoring(100);
  await vi.advanceTimersByTimeAsync(100); stop(); stop();
  if (completion === 'resolve') pending.resolve({ ok: false }); else pending.reject(new Error('offline'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(session.setItem).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled(); expect(console.warn).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it('handles persistence failure without leaving monitoring stuck', async () => {
  session.setItem.mockImplementationOnce(() => { throw new Error('private storage error'); });
  const stop = deploymentHealthChecker.startContinuousMonitoring(100);
  await vi.advanceTimersByTimeAsync(200); stop();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(console.error).toHaveBeenCalledExactlyOnceWith('Health monitoring error');
});
