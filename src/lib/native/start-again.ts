import { Capacitor } from '@capacitor/core';

/** Android builds the page's first content while its own unlock window covers it. The screen reader then often gets an
 *  empty page and keeps it. A page that starts once that window is gone is always read. */
export const mustStartAgain = () => Capacitor.getPlatform() === 'android';

/** Loads the page again once it is drawn in front, not while that window still covers it. */
export function startAgain(): Promise<void> {
  return new Promise(done => {
    const load = () => { window.location.reload(); done(); };
    const drawn = () => requestAnimationFrame(() => requestAnimationFrame(() => window.setTimeout(load, 300)));
    if (document.hidden) document.addEventListener('visibilitychange', drawn, { once: true }); else drawn();
  });
}
