/**
 * Phones lay their keyboard over the page instead of making the page smaller. This tells the
 * styles how much can still be seen (see "typing on a phone" in swallow.css), so that a form
 * always fits above the keyboard: data-keys is "open", or "low" when even that is too little
 * for the title.
 */
export function watchKeyboard() {
  const view = window.visualViewport, root = document.documentElement;
  if (!view || !window.matchMedia?.('(pointer: coarse)').matches) return;
  let width = 0, tallest = 0;
  const fit = () => {
    if (view.scale > 1.05) return; // The person has zoomed in.
    if (view.width !== width) { width = view.width; tallest = 0; }
    tallest = Math.max(tallest, view.height, window.innerHeight);
    const typing = document.activeElement?.matches('input, textarea') ?? false;
    // Leaving a field doesn't count: a tap on the button must find it where it was.
    const open = tallest - view.height > 120 && (typing || root.hasAttribute('data-keys'));
    if (!open) return root.removeAttribute('data-keys');
    root.style.setProperty('--seen-top', `${view.offsetTop}px`);
    root.style.setProperty('--seen-height', `${view.height}px`);
    root.dataset.keys = 'open';
    const screen = document.querySelector('.ax');
    if (screen && screen.scrollHeight > screen.clientHeight + 1) root.dataset.keys = 'low';
  };
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', fit);
  document.addEventListener('focusin', fit);
}
