import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchKeyboard } from '@/lib/keyboard';

const root = document.documentElement;
let view: EventTarget & { width: number; height: number; offsetTop: number; scale: number };
const seen = (height: number) => { view.height = height; view.dispatchEvent(new Event('resize')); };
beforeEach(() => {
  view = Object.assign(new EventTarget(), { width: 390, height: 664, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', view);
  vi.stubGlobal('innerHeight', 664);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  document.body.innerHTML = '<main class="ax"><input><button>Next</button></main>';
  watchKeyboard();
});
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; root.removeAttribute('data-keys'); });

it('fits the form above the keyboard until the keyboard is gone', () => {
  document.querySelector('input')!.focus();
  seen(330);
  expect(root.dataset.keys).toBe('open');
  expect(root.style.getPropertyValue('--seen-height')).toBe('330px');
  document.querySelector('button')!.focus(); // A tap on the button must not move the button.
  view.dispatchEvent(new Event('scroll'));
  expect(root.dataset.keys).toBe('open');
  seen(664);
  expect(root.dataset.keys).toBeUndefined();
});
it('gives up the title when the form is still too long', () => {
  Object.defineProperty(document.querySelector('.ax'), 'scrollHeight', { value: 400 });
  document.querySelector('input')!.focus();
  seen(330);
  expect(root.dataset.keys).toBe('low');
});
it('leaves the page alone when only the address bar moves, nobody types or the page is zoomed in', () => {
  seen(300);
  expect(root.dataset.keys).toBeUndefined();
  document.querySelector('input')!.focus();
  seen(600);
  expect(root.dataset.keys).toBeUndefined();
  view.scale = 2; seen(300);
  expect(root.dataset.keys).toBeUndefined();
});
