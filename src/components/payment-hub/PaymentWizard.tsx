import { memo } from 'react';
import { cn } from '@/lib/utils';

interface PaymentWizardProps {
  onComplete: () => void;
  className?: string;
}

/** Guided sending is unavailable until verified submission and recovery are wired. */
export const PaymentWizard = memo(function PaymentWizard({ className }: PaymentWizardProps) {
  return (
    <section className={cn('p-6 space-y-3 text-white', className)}>
      <h2 className="text-xl font-semibold">Guided payments unavailable</h2>
      <p role="status">Sending is temporarily unavailable. No transfer or top-up can be started here.</p>
      <p className="text-white/70">Saved templates remain available in the Templates tab.</p>
      <button type="button" disabled className="rounded-md bg-white/10 px-4 py-2">Sending unavailable</button>
    </section>
  );
});
