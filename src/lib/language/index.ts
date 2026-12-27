import { createElement, Fragment, useSyncExternalStore, type ReactNode } from 'react';
import type german from './de';

/** Every text in the app, by its English words. A new text needs a line in de.ts and in sq.ts. */
export type Text = Extract<keyof typeof german, string>;
export type Words = Record<Text, string>;
export type Language = 'en' | 'de' | 'sq';

/** Each in its own words, so people find theirs whatever the app shows now. */
export const LANGUAGES: readonly (readonly [Language, string])[] = [['sq', 'Shqip'], ['de', 'Deutsch'], ['en', 'English']];

const files: Record<Exclude<Language, 'en'>, () => Promise<{ default: Words }>> = { de: () => import('./de'), sq: () => import('./sq') };
const CHOSEN = 'alprax:language';
const isLanguage = (value: unknown): value is Language => LANGUAGES.some(([code]) => code === value);

let language: Language = 'en';
let words: Words | null = null;
let wanted = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const currentLanguage = () => language;
/** Draws the component again when the language changes. App uses it, which covers every screen. */
export const useLanguage = (): Language => useSyncExternalStore(subscribe, currentLanguage);

const pattern = /\{(\w+)\}/g;

/** The text in the person's language, with {names} filled in. */
export function t(text: Text, values: Record<string, string | number> = {}): string {
  return (words?.[text] ?? text).replace(pattern, (whole, name: string) => String(values[name] ?? whole));
}

/** The same for a text with a drawn part in the middle, like a bold email. */
export function withParts(text: Text, parts: Record<string, ReactNode>): ReactNode {
  return (words?.[text] ?? text).split(pattern).map((part, index) => createElement(Fragment, { key: index }, index % 2 ? parts[part] : part));
}

/** For words that don't come from the app's own code, like a server's message: undefined when they aren't known. */
export function translated(text: string): string | undefined {
  return words ? (words as Record<string, string | undefined>)[text] : text;
}

/** What the sign-in server said, or our own words where its answer isn't known in the person's language. */
export function serverText(error: unknown, otherwise: Text): string {
  return (error instanceof Error ? translated(error.message) : undefined) ?? t(otherwise);
}

/** The language chosen on this device, or else the first one of the phone or browser that Alprax speaks. */
export function preferredLanguage(): Language {
  try {
    const chosen = localStorage.getItem(CHOSEN);
    if (isLanguage(chosen)) return chosen;
  } catch { /* Go by the browser. */ }
  return (navigator.languages ?? [navigator.language]).map(tag => tag.slice(0, 2).toLowerCase()).find(isLanguage) ?? 'en';
}

/** Rejects, and leaves everything as it was, when the words can't be loaded. */
export async function showLanguage(next: Language): Promise<void> {
  const request = ++wanted;
  const loaded = next === 'en' ? null : (await files[next]()).default;
  if (request !== wanted) return; // Another one was chosen meanwhile.
  language = next;
  words = loaded;
  document.documentElement.lang = next;
  listeners.forEach(listener => listener());
}

/** Shows a language and keeps it on this device. */
export async function chooseLanguage(next: Language): Promise<void> {
  await showLanguage(next);
  try { localStorage.setItem(CHOSEN, next); } catch { /* For this visit only. */ }
}

const ALBANIAN_MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];
const two = (value: number) => String(value).padStart(2, '0');

/** "27 Dec", "December 2025" or "27 Dec 2026, 14:05". Not every browser knows the Albanian months, so they are written here. */
export function dateText(date: Date, style: 'day' | 'month' | 'month-year' | 'time'): string {
  const month = ALBANIAN_MONTHS[date.getMonth()], year = date.getFullYear();
  if (language === 'sq') {
    if (style === 'month') return month;
    if (style === 'month-year') return `${month} ${year}`;
    const day = `${date.getDate()} ${month}`;
    return style === 'day' ? day : `${day} ${year}, ${two(date.getHours())}:${two(date.getMinutes())}`;
  }
  const locale = language === 'de' ? 'de-DE' : 'en-GB';
  if (style === 'time') return date.toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (style === 'day') return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  return date.toLocaleDateString(locale, { month: 'long', ...(style === 'month' ? {} : { year: 'numeric' }) });
}
