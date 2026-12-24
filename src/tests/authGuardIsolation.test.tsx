import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ user: { id: 'owner-a' } as { id: string } | null, loading: false }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
import { AuthGuard } from '@/components/auth/AuthGuard';

function PrivateForm() {
  const [recipient, setRecipient] = useState('');
  return <input aria-label="Selected recipient" value={recipient} onChange={event => setRecipient(event.target.value)} />;
}
const page = () => <MemoryRouter><Routes>
  <Route path="/" element={<AuthGuard><PrivateForm /></AuthGuard>} />
  <Route path="/login" element={<Link to="/">Return to form</Link>} />
</Routes></MemoryRouter>;
beforeEach(() => { auth.user = { id: 'owner-a' }; auth.loading = false; });
afterEach(() => { cleanup(); sessionStorage.clear(); });

it('clears private form selections on a direct authenticated owner change', () => {
  const view = render(page());
  fireEvent.change(screen.getByLabelText('Selected recipient'), { target: { value: 'Private recipient A' } });
  expect(screen.getByLabelText('Selected recipient')).toHaveValue('Private recipient A');
  auth.user = { id: 'owner-b' };
  view.rerender(page());
  expect(screen.getByLabelText('Selected recipient')).toHaveValue('');
  auth.user = { id: 'owner-a' };
  view.rerender(page());
  expect(screen.getByLabelText('Selected recipient')).toHaveValue('');
});

it('preserves current form state when the same owner receives a refreshed user object', () => {
  const view = render(page());
  fireEvent.change(screen.getByLabelText('Selected recipient'), { target: { value: 'Current selection' } });
  auth.user = { id: 'owner-a' };
  view.rerender(page());
  expect(screen.getByLabelText('Selected recipient')).toHaveValue('Current selection');
});

it.each(['loading', 'logout'])('hides and discards private form state during %s', state => {
  const view = render(page());
  fireEvent.change(screen.getByLabelText('Selected recipient'), { target: { value: 'Private selection' } });
  if (state === 'loading') auth.loading = true;
  else auth.user = null;
  view.rerender(page());
  expect(screen.queryByLabelText('Selected recipient')).not.toBeInTheDocument();
  auth.loading = false;
  auth.user = { id: 'owner-a' };
  view.rerender(page());
  if (state === 'logout') fireEvent.click(screen.getByRole('link', { name: 'Return to form' }));
  expect(screen.getByLabelText('Selected recipient')).toHaveValue('');
});
