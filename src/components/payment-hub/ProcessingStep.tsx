import { memo } from 'react';

export interface ProcessingStepProps {
  data: Record<string, unknown>;
  onNext: (data?: Record<string, unknown>) => void;
  onBack: () => void;
  isProcessing: boolean;
  setIsProcessing: (processing: boolean) => void;
}

/** Never manufacture completion evidence or advance a payment from a timer. */
export const ProcessingStep = memo(function ProcessingStep(_props: ProcessingStepProps) {
  return (
    <section className="p-6 text-center space-y-3 text-white">
      <h3 className="text-xl font-semibold">Payment processing unavailable</h3>
      <p role="status">No payment completion has been verified. Sending is temporarily unavailable.</p>
    </section>
  );
});
