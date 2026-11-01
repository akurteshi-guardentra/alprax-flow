interface PaymentMethodSelectorProps {
  onSelect: (method: string) => void;
  selected: string;
  amount: number; // Amount in cents; retained for existing callers.
  onPaymentComplete: () => void;
}

/** This selector cannot submit funds until verified provider collection is connected. */
export function PaymentMethodSelector(_props: PaymentMethodSelectorProps) {
  return (
    <section className="space-y-3 text-white" aria-label="Funding availability">
      <h2 className="text-xl font-semibold">Adding funds is temporarily unavailable</h2>
      <p role="status">No payment can be started from this screen.</p>
      <button type="button" disabled className="rounded-md bg-white/10 px-4 py-2">
        Funding unavailable
      </button>
    </section>
  );
}
