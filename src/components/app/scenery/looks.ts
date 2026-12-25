import { useSyncExternalStore } from 'react';
import { landOf } from '@/lib/land';
import type { Look } from './art';

/** Drawn people. The first five are used for others, picked by name only, so they avoid beards and dresses. */
export const LOOKS: Look[] = [
  { skin: '#f6cfb0', hair: '#5b2f2c', top: '#cf2946', legs: '#5b3a63', style: 'short', back: '#ffc9c2' },
  { skin: '#eab78f', hair: '#3a2530', top: '#2f7fa8', legs: '#33375c', style: 'cap', back: '#b8e2ee' },
  { skin: '#f5c6a5', hair: '#a4532f', top: '#2d8f74', legs: '#5b3a63', style: 'bun', back: '#c6e6bd' },
  { skin: '#edbb93', hair: '#2d2231', top: '#7a56b0', legs: '#33375c', style: 'short', back: '#d9ccf2' },
  { skin: '#c98f66', hair: '#2d2231', top: '#e0782f', legs: '#5b3a63', style: 'bun', back: '#ffe09a' },
  { skin: '#f3c39d', hair: '#4a2430', top: '#ffb938', legs: '#3d5a98', style: 'long', back: '#ffe09a' },
  { skin: '#eab78f', hair: '#3a2530', top: '#ffb938', legs: '#3d5a98', style: 'beard', back: '#b8e2ee' },
  { skin: '#8f5b3e', hair: '#241a22', top: '#2d8f74', legs: '#33375c', style: 'short', back: '#c6e6bd' },
  { skin: '#f6cfb0', hair: '#b9aeb6', top: '#cf2946', legs: '#5b3a63', style: 'bun', dress: true, back: '#ffc9c2' },
  { skin: '#c98f66', hair: '#2d2231', top: '#7a56b0', legs: '#33375c', style: 'long', back: '#d9ccf2' },
];
const FOR_OTHERS = 5;

/** The same person always gets the same picture. */
export function lookFor(name: string): Look {
  let sum = 0;
  for (const letter of name) sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973;
  return LOOKS[sum % FOR_OTHERS];
}

/** The person using the app, as the scenery sees them. */
interface Me { ownerId: string | null; look: number; mountains: number }
let me: Me = { ownerId: null, look: 0, mountains: landOf(null).mountains };
const listeners = new Set<() => void>();
const change = (next: Me) => { me = next; listeners.forEach(notify => notify()); };
const storageKey = (ownerId: string) => `alprax:look:${ownerId}`;

function savedLook(ownerId: string): number {
  try {
    const saved = Number(localStorage.getItem(storageKey(ownerId)) ?? NaN);
    return Number.isInteger(saved) && saved >= 0 && saved < LOOKS.length ? saved : 0;
  } catch { return 0; }
}

export function setMe(ownerId: string | null, country: unknown) {
  const mountains = landOf(country).mountains;
  if (me.ownerId !== ownerId || me.mountains !== mountains) change({ ownerId, mountains, look: ownerId ? savedLook(ownerId) : 0 });
}

/** The choice stays on this device; it is decoration, not account data. */
export function nextLook() {
  if (!me.ownerId) return;
  const look = (me.look + 1) % LOOKS.length;
  try { localStorage.setItem(storageKey(me.ownerId), String(look)); } catch { /* Kept until the app closes. */ }
  change({ ...me, look });
}

export function useMe() {
  const current = useSyncExternalStore(notify => { listeners.add(notify); return () => { listeners.delete(notify); }; }, () => me);
  return { look: LOOKS[current.look], mountains: current.mountains };
}
