import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  env: { isDevelopment: true, FEATURES: { ENABLE_DEBUG_PANEL: false } },
  parts: [] as BlobPart[], createUrl: vi.fn(), revokeUrl: vi.fn(),
}));
vi.mock('@/config/environment', () => ({ ENV: mocks.env }));
vi.mock('@/contexts/AuthContext', () => { throw new Error('Account access forbidden'); });
vi.mock('@/utils/error-tracking', () => { throw new Error('Raw error access forbidden'); });
vi.mock('@/integrations/supabase/client', () => { throw new Error('Client access forbidden'); });
vi.mock('@supabase/supabase-js', () => { throw new Error('SDK access forbidden'); });
import { ProductionDebugPanel } from '@/components/debug/ProductionDebugPanel';
let storageRead: ReturnType<typeof vi.spyOn>;
const previousUrl = window.location.href;
beforeEach(() => {
  vi.clearAllMocks(); mocks.env.isDevelopment = true; mocks.env.FEATURES.ENABLE_DEBUG_PANEL = false; mocks.parts = [];
  storageRead = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('Storage access forbidden'); });
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('Session storage access forbidden'); });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
  vi.stubGlobal('Blob', vi.fn(function(parts: BlobPart[]) { mocks.parts = parts; return {}; }));
  mocks.createUrl.mockReturnValue('blob:diagnostics-test');
  vi.stubGlobal('URL', class extends URL { static createObjectURL = mocks.createUrl; static revokeObjectURL = mocks.revokeUrl; });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  window.history.replaceState(null, '', '/profile?token=private-query#private-recovery');
});
afterEach(() => { cleanup(); window.history.replaceState(null, '', previousUrl); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function open() { render(<ProductionDebugPanel />); fireEvent.click(screen.getByRole('button', { name: 'Debug' })); }
function download() { fireEvent.click(screen.getByRole('button', { name: 'Download diagnostics' })); }
describe('debug diagnostics positive allowlist', () => {
  it('exports only fixed schema version, generated timestamp and normalized mode without reading storage', () => {
    open(); download(); expect(mocks.parts).toHaveLength(1); const encoded = mocks.parts[0]; expect(typeof encoded).toBe('string');
    const payload: unknown = JSON.parse(String(encoded));
    expect(payload).toEqual({ schemaVersion: 1, environment: 'development', generatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
    expect(String(encoded)).not.toMatch(/private|token|email|user|localStorage|errors|actions/); expect(storageRead).not.toHaveBeenCalled();
    expect(mocks.revokeUrl).toHaveBeenCalledWith('blob:diagnostics-test'); expect(document.querySelector('a[download]')).toBeNull();
  });
  it('does not load or render raw stored activity or errors when opened', () => {
    open(); expect(storageRead).not.toHaveBeenCalled(); expect(screen.queryByText('Recent Actions')).toBeNull(); expect(screen.queryByText('Errors')).toBeNull();
    expect(screen.getByText(/Account details, stored data, errors and activity are not included/)).toBeTruthy(); expect(screen.queryByText(/private-query|private-recovery/)).toBeNull();
  });
  it('keeps the production gate closed unless explicitly enabled', () => {
    mocks.env.isDevelopment = false; render(<ProductionDebugPanel />); expect(screen.queryByRole('button', { name: 'Debug' })).toBeNull(); expect(storageRead).not.toHaveBeenCalled(); expect(mocks.createUrl).not.toHaveBeenCalled();
  });
  it('exports normalized production mode when explicitly enabled', () => {
    mocks.env.isDevelopment = false; mocks.env.FEATURES.ENABLE_DEBUG_PANEL = true; open(); download(); expect(JSON.parse(String(mocks.parts[0])).environment).toBe('production');
  });
  it('cleans the object URL and temporary anchor even when simulated download fails', () => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementationOnce(() => { throw new Error('private failure'); }); open(); download();
    expect(mocks.revokeUrl).toHaveBeenCalledWith('blob:diagnostics-test'); expect(document.querySelector('a[download]')).toBeNull(); expect(screen.getByRole('alert').textContent).toBe('Diagnostics could not be downloaded. Try again.');
    download(); expect(screen.queryByRole('alert')).toBeNull();
  });
  it('handles object URL creation failure without attempting an actual download', () => {
    mocks.createUrl.mockImplementationOnce(() => { throw new Error('private'); }); open(); download(); expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled(); expect(screen.getByRole('alert')).toBeTruthy(); expect(mocks.revokeUrl).not.toHaveBeenCalled();
  });
});
