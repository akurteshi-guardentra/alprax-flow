import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { absoluteAppUrl, appBasePath, appLocalPath, hostedAppPath } from '@/lib/app-base';
import { getNextParam, withNext } from '@/lib/next-redirect';
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); vi.unstubAllEnvs(); });
function CurrentRoute() { return createElement('p', null, useLocation().pathname); }
describe.each(['/', '/alprax-flow/'])('hosting boundary %s', base => {
  it('matches app-local routes through a real BrowserRouter basename', () => {
    vi.stubEnv('BASE_URL', base); window.history.replaceState(null, '', `${base}dashboard`);
    render(createElement(BrowserRouter, { basename: appBasePath().slice(0, -1) || '/', future: { v7_startTransition: true, v7_relativeSplatPath: true } },
      createElement(Routes, null, createElement(Route, { path: '/dashboard', element: createElement(CurrentRoute) }))));
    expect(screen.getByText('/dashboard')).toBeTruthy();
  });
  it('builds email callback URL and prefixes hosted paths exactly once', () => {
    vi.stubEnv('BASE_URL', base);
    const expected = `${base}reset-password`;
    expect(absoluteAppUrl('/reset-password', 'https://fixture.invalid')).toBe(`https://fixture.invalid${expected}`);
    expect(hostedAppPath(expected)).toBe(expected);
    expect(appLocalPath(expected)).toBe('/reset-password');
    expect(appBasePath()).toBe(base);
  });
  it('keeps canonical consent next app-local and query/hash intact', () => {
    const local = '/.lovable/oauth/consent?authorization_id=fixture%26value#section';
    const hosted = hostedAppPath(local, base);
    expect(appLocalPath(hosted, base)).toBe(local);
    const login = hostedAppPath(withNext('/login', local), base);
    expect(getNextParam(new URL(login, 'https://fixture.invalid').search)).toBe(local);
  });
  it.each(['https://evil.invalid/', '//evil.invalid/', '/\\evil.invalid', '/ok\nother', '/%5cevil', '/%00bad', '/%2f%2fevil'])('rejects unsafe boundary value %s', value => {
    expect(() => hostedAppPath(value, base)).toThrow(); expect(() => appLocalPath(value, base)).toThrow();
  });
});
it('does not confuse a similarly named repository with the base segment', () => {
  expect(hostedAppPath('/alprax-flow-extra/path', '/alprax-flow/')).toBe('/alprax-flow/alprax-flow-extra/path');
  expect(() => appLocalPath('/alprax-flow-extra/path', '/alprax-flow/')).toThrow('outside application');
  expect(() => appLocalPath('/dashboard', '/alprax-flow/')).toThrow('outside application');
  expect(appLocalPath('/alprax-flow?x=1#h', '/alprax-flow/')).toBe('/?x=1#h');
});
it.each(['/alprax-flow//evil.invalid', '/alprax-flow/%2f%2fevil.invalid', '/alprax-flow/%5cevil', '/alprax-flow/%00bad', '/alprax-flow/\\evil', '/alprax-flow/\nbad'])('never exposes an unsafe app-local path after stripping the base: %s', path => {
  expect(() => appLocalPath(path, '/alprax-flow/')).toThrow();
});
it.each(['/alprax-flow', '/alprax-flow/'])('matches the Pages root with optional trailing slash: %s', pathname => {
  window.history.replaceState(null, '', pathname);
  render(createElement(BrowserRouter, { basename: appBasePath('/alprax-flow/').slice(0, -1), future: { v7_startTransition: true, v7_relativeSplatPath: true } },
    createElement(Routes, null, createElement(Route, { path: '/', element: createElement(CurrentRoute) }))));
  expect(screen.getByText('/')).toBeTruthy();
});
it.each(['https://evil.invalid/', '//other/', '/path', '/a//b/', '/bad\\path/', '/a?x/'])('rejects invalid configured base %s', base => {
  expect(() => appBasePath(base)).toThrow();
});
it('retains existing login validation for malicious next without promoting it to an external URL', () => {
  expect(getNextParam('?next=https%3A%2F%2Fevil.invalid')).toBeNull();
  expect(absoluteAppUrl(getNextParam('?next=%2F%2Fevil.invalid') ?? '/dashboard', 'https://fixture.invalid', '/alprax-flow/')).toBe('https://fixture.invalid/alprax-flow/dashboard');
});
