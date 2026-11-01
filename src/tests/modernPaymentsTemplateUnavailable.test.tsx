import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), error: vi.fn(), useTemplate: undefined as (() => void) | undefined }));
vi.mock('sonner', () => ({ toast: { info: mocks.info, success: mocks.success, error: mocks.error } }));
vi.mock('@/components/payment-hub/PaymentTemplates', () => ({ PaymentTemplates: ({ onUseTemplate }: ComponentProps<typeof import('@/components/payment-hub/PaymentTemplates').PaymentTemplates>) => {
  mocks.useTemplate = () => onUseTemplate({ id: 'synthetic-template', name: 'Private saved template', recipientName: 'Private recipient', amount: '50', currency: 'USD', frequency: 'once', isActive: true });
  return <button onClick={mocks.useTemplate}>Use saved template</button>;
} }));
vi.mock('@/components/remittance/FiatPaymentForm', () => ({ FiatPaymentForm: () => <p>Mock quick form</p> }));
vi.mock('@/components/payment-hub/PaymentWizard', () => ({ PaymentWizard: () => <p>Mock wizard</p> }));
vi.mock('@/components/payment/PaymentErrorBoundary', () => ({ PaymentErrorBoundary: ({ children }: PropsWithChildren) => <>{children}</> }));
vi.mock('@/components/ui/ResponsiveContainer', () => ({ ResponsiveContainer: ({ children }: PropsWithChildren) => <>{children}</> }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useTransferTemplates', () => { throw new Error('Real template mutation hook forbidden'); });
vi.mock('@/integrations/supabase/client', () => { throw new Error('Client forbidden'); });
vi.mock('@supabase/supabase-js', () => { throw new Error('SDK forbidden'); });
import ModernPayments from '@/pages/ModernPayments';
beforeEach(() => { vi.clearAllMocks(); mocks.useTemplate = undefined; vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); })); vi.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function openTemplates() {
  render(<ModernPayments />); fireEvent.mouseDown(screen.getByRole('tab', { name: 'Templates' }), { button: 0, ctrlKey: false });
}
describe('template use unavailable feedback', () => {
  it('shows fixed unavailable feedback without exposing template details or claiming payment success', () => {
    openTemplates(); fireEvent.click(screen.getByRole('button', { name: 'Use saved template' }));
    expect(mocks.info).toHaveBeenCalledWith('Starting a payment from a template is currently unavailable.'); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled(); expect(console.log).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps the template view selected and makes repeated use an informational action only', () => {
    openTemplates(); const button = screen.getByRole('button', { name: 'Use saved template' }); fireEvent.click(button); fireEvent.click(button);
    expect(mocks.info).toHaveBeenCalledTimes(2); expect(screen.getByRole('tab', { name: 'Templates' })).toHaveAttribute('aria-selected', 'true'); expect(console.log).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('does not announce template use before the user selects it', () => {
    openTemplates(); expect(mocks.info).not.toHaveBeenCalled(); expect(console.log).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});
