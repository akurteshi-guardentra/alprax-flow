import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
const notFound = readFileSync(resolve(process.cwd(), 'public/404.html'), 'utf8');
const index = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
function script(html: string, id: string): string {
  const match = html.match(new RegExp(`<script id="${id}">([\\s\\S]*?)<\\/script>`));
  if (!match) throw new Error('Bootstrap script missing');
  return match[1];
}
function execute(html: string, id: string, href: string, base = '/alprax-flow/') {
  const url = new URL(href); const replace = vi.fn(); const replaceState = vi.fn();
  const location = { origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash, replace };
  const forbidden = vi.fn(() => { throw new Error('Unexpected external or persistence effect'); });
  runInNewContext(script(html, id).replace('%BASE_URL%', base), {
    window: { location, history: { replaceState }, localStorage: { setItem: forbidden }, sessionStorage: { setItem: forbidden } },
    URL, URLSearchParams, console: { log: forbidden, error: forbidden }, fetch: forbidden,
  }, { timeout: 1000 });
  expect(forbidden).not.toHaveBeenCalled();
  return { replace, replaceState };
}
const origin = 'https://fixture.invalid';
const encoded = (path: string) => `${origin}/alprax-flow/?__alprax_path=${encodeURIComponent(path)}`;
describe('actual Pages HTML bootstrap scripts', () => {
  it.each([
    '/alprax-flow/dashboard',
    '/alprax-flow/.lovable/oauth/consent?authorization_id=fixture%26nested%3Dvalue',
    '/alprax-flow/login?next=%2F.lovable%2Foauth%2Fconsent%3Fauthorization_id%3Dfixture',
    '/alprax-flow/reset-password?code=synthetic-code&next=%2Fdashboard',
    '/alprax-flow/payments?literal=%252F&space=a+b&empty=',
  ])('round trips path/query with fragment kept only in the hash: %s', path => {
    const hash = '#access_token=synthetic-fixture&type=recovery';
    const redirect = execute(notFound, 'alprax-pages-redirect', origin + path + hash);
    expect(redirect.replace).toHaveBeenCalledTimes(1);
    const trampoline = new URL(redirect.replace.mock.calls[0][0], origin);
    expect(trampoline.pathname).toBe('/alprax-flow/'); expect(trampoline.hash).toBe(hash);
    expect(trampoline.search).not.toContain('access_token'); expect(trampoline.searchParams.get('__alprax_path')).toBe(path);
    const restored = execute(index, 'alprax-pages-restore', trampoline.href);
    expect(restored.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', path + hash);
    expect(restored.replace).not.toHaveBeenCalled();
  });
  it.each([
    'https://evil.invalid/path', '//evil.invalid/path', '/other-repository/dashboard', '/alprax-flow-other/dashboard',
    '/alprax-flow//evil.invalid', '/alprax-flow/%2f%2fevil.invalid', '/alprax-flow/%5cevil', '/alprax-flow/%00bad',
    '/alprax-flow/%0abad', '/alprax-flow/%7fbad', '/alprax-flow/%GG', '/alprax-flow/a%2f..%2f..%2fevil',
    '/alprax-flow/../outside', '/alprax-flow/path#injected-fragment', '/alprax-flow/\\evil', '/alprax-flow/\nbad',
    '/alprax-flow/path?malformed=%GG',
  ])('rejects unsafe restoration payload without navigation: %s', path => {
    const result = execute(index, 'alprax-pages-restore', encoded(path) + '#kept');
    expect(result.replaceState).not.toHaveBeenCalled(); expect(result.replace).not.toHaveBeenCalled();
  });
  it.each([
    '/other-repository/deep', '/alprax-flow-other/deep', '/alprax-flow//evil.invalid',
    '/alprax-flow/%2f%2fevil.invalid', '/alprax-flow/%5cevil', '/alprax-flow/%00bad', '/alprax-flow/%GG',
    '/alprax-flow/a%2f..%2f..%2fevil', '/alprax-flow/?already=root',
  ])('does not redirect invalid or foreign 404 path: %s', path => {
    expect(execute(notFound, 'alprax-pages-redirect', origin + path).replace).not.toHaveBeenCalled();
  });
  it.each([
    '?__alprax_path=%2Falprax-flow%2Fdashboard&__alprax_path=%2Falprax-flow%2Fpayments',
    '?__alprax_path=%2Falprax-flow%2Fdashboard&other=1',
    '?__alprax_path=', '?__alprax_path=%252Falprax-flow%252Fdashboard', '?unrelated=value',
  ])('rejects duplicate, ambiguous or double-encoded transport query: %s', query => {
    expect(execute(index, 'alprax-pages-restore', origin + '/alprax-flow/' + query).replaceState).not.toHaveBeenCalled();
  });
  it('does not interpret a Pages payload in a root-hosted application', () => {
    expect(execute(index, 'alprax-pages-restore', encoded('/alprax-flow/dashboard'), '/').replaceState).not.toHaveBeenCalled();
    expect(execute(index, 'alprax-pages-restore', origin + '/?__alprax_path=%2Falprax-flow%2Fdashboard', '/').replaceState).not.toHaveBeenCalled();
  });
  it('restores only on the exact Pages root', () => {
    expect(execute(index, 'alprax-pages-restore', origin + '/alprax-flow/login?__alprax_path=%2Falprax-flow%2Fdashboard').replaceState).not.toHaveBeenCalled();
  });
  it('restoration precedes every module/bootstrap and removes the inherited development module', () => {
    expect(index.indexOf('<script')).toBe(index.indexOf('<script id="alprax-pages-restore">'));
    expect(index.indexOf('id="alprax-pages-restore"')).toBeLessThan(index.indexOf('type="module"'));
    expect(index).not.toContain('gptengineer.js'); expect(notFound).not.toContain('http-equiv="refresh"');
  });
});
