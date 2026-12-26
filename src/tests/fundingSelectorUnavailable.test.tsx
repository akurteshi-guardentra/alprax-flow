import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/hooks/useFundingIntegration', () => { throw new Error('Funding hook forbidden in unavailable UI'); });
vi.mock('@/services/FundingIntegrationService', () => { throw new Error('Funding service forbidden in unavailable UI'); });
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real client forbidden'); });
vi.mock('@/contexts/AuthContext', () => { throw new Error('Auth context forbidden'); });
vi.mock('@stellar/stellar-sdk', () => { throw new Error('SDK forbidden'); });
vi.mock('@stripe/stripe-js', () => { throw new Error('Payment SDK forbidden'); });
import { PaymentMethodSelector } from '@/components/payment/PaymentMethodSelector';
import AddFunds from '@/pages/AddFunds';
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(['', 'card', 'apple_pay', 'bank_transfer', 'unsupported'])('keeps selector unavailable for preset %s without callbacks or processing', selected => {
  const onSelect = vi.fn(), onPaymentComplete = vi.fn();
  render(<StrictMode><PaymentMethodSelector selected={selected} amount={1050} onSelect={onSelect} onPaymentComplete={onPaymentComplete} /></StrictMode>);
  const button = screen.getByRole('button', { name: 'Funding unavailable' });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByRole('status')).toHaveTextContent('No payment can be started from this screen.');
  expect(onSelect).not.toHaveBeenCalled();
  expect(onPaymentComplete).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByText(/successfully|Processing Payment|Pay \$/)).not.toBeInTheDocument();
});

it('shows Add Funds unavailable upfront without collecting an amount or starting funding', () => {
  render(<StrictMode><MemoryRouter initialEntries={['/add-funds']}>
    <Routes><Route path="/add-funds" element={<AddFunds />} /><Route path="/dashboard" element={<h1>Dashboard fixture</h1>} /></Routes>
  </MemoryRouter></StrictMode>);
  expect(screen.getByRole('heading', { name: 'Add money' })).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('No payment can be started from this screen.');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(10000));
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByText(/Successfully added|Funding completed|Processing Payment/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('heading', { name: 'Dashboard fixture' })).toBeInTheDocument();
});
