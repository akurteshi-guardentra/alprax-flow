import { siteOrigin } from '@/lib/native/platform';

/** Hosting boundary only. Router navigation and `next` values remain app-local. */
export function appBasePath(base: string = import.meta.env.BASE_URL): string {
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(base)) throw new Error('Invalid application base');
  return base;
}

function forbiddenCharacters(value: string): boolean {
  return [...value].some(character => character === '\\' || character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127);
}

function localPath(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//') || forbiddenCharacters(value)) throw new Error('Invalid local path');
  const parsed = new URL(value, 'https://app.invalid');
  const decodedPath = decodeURIComponent(parsed.pathname);
  if (parsed.origin !== 'https://app.invalid' || parsed.pathname.startsWith('//') || decodedPath.startsWith('//')
    || forbiddenCharacters(decodedPath)) throw new Error('Invalid local path');
  return parsed.pathname + parsed.search + parsed.hash;
}

/** Strip only an exact hosting segment; a different repository is outside this app. */
export function appLocalPath(hostedPath: string, base: string = import.meta.env.BASE_URL): string {
  const normalizedBase = appBasePath(base);
  const safe = localPath(hostedPath);
  if (normalizedBase === '/') return safe;
  const parsed = new URL(safe, 'https://app.invalid');
  const prefix = normalizedBase.slice(0, -1);
  if (parsed.pathname !== prefix && !parsed.pathname.startsWith(normalizedBase)) throw new Error('Path outside application');
  const pathname = parsed.pathname.slice(prefix.length) || '/';
  return localPath(pathname + parsed.search + parsed.hash);
}

/** Prefix at the browser/absolute-URL boundary, tolerating an already hosted path once. */
export function hostedAppPath(path: string, base: string = import.meta.env.BASE_URL): string {
  const normalizedBase = appBasePath(base);
  const safe = localPath(path);
  if (normalizedBase === '/') return safe;
  const parsed = new URL(safe, 'https://app.invalid');
  const prefix = normalizedBase.slice(0, -1);
  if (parsed.pathname === prefix || parsed.pathname.startsWith(normalizedBase)) return safe;
  return prefix + safe;
}

/** For links that leave this device. In the phone apps they point at the website. */
export function absoluteAppUrl(path: string, origin: string = siteOrigin(), base: string = import.meta.env.BASE_URL): string {
  const target = new URL(origin);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password
    || target.pathname !== '/' || target.search || target.hash) throw new Error('Invalid application origin');
  return target.origin + hostedAppPath(path, base);
}
