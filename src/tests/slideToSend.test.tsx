import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SlideToSend } from '@/components/app/SlideToSend';

const send = vi.fn();
const button = () => screen.getByRole('button', { name: 'Send €50.00' });
const mount = (disabled = false) => {
  const view = render(<SlideToSend label="Send €50.00" disabled={disabled} onSend={send} />);
  // jsdom has no layout: a 300 px track with a 58 px knob leaves 230 px to slide.
  Object.defineProperty(view.container.querySelector('.ax-slide'), 'clientWidth', { value: 300 });
  Object.defineProperty(button(), 'offsetWidth', { value: 58 });
};
const slide = (distance: number, end: 'pointerUp' | 'pointerCancel' = 'pointerUp') => {
  const at = (type: string, clientX: number) => fireEvent(button(), new MouseEvent(type, { bubbles: true, clientX }));
  at('pointerdown', 0); at('pointermove', distance / 2); at('pointermove', distance);
  at(end.toLowerCase(), distance);
  // Browsers follow a drag that ends on the button with a click.
  if (end === 'pointerUp') fireEvent.click(button());
};
beforeEach(() => { vi.clearAllMocks(); });

it('sends once when it is slid all the way', () => {
  mount(); slide(230);
  expect(send).toHaveBeenCalledOnce();
});

it('sends nothing when it is let go early or the drag is interrupted', () => {
  mount(); slide(150); slide(230, 'pointerCancel');
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText('Slide to send')).toBeInTheDocument();
});

it('needs a second press without sliding, and forgets the first one when the person moves on', () => {
  mount();
  fireEvent.click(button());
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText('Press again to send')).toBeInTheDocument();
  fireEvent.blur(button());
  fireEvent.click(button());
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(button());
  expect(send).toHaveBeenCalledOnce();
});

it('does nothing while it is disabled', () => {
  mount(true); slide(230); fireEvent.click(button());
  expect(send).not.toHaveBeenCalled();
});
