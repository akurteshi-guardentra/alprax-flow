import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { PaymentMethodSelector } from './PaymentMethodSelector';
import { StripeCardPaymentWrapper } from '@/components/payment/StripeCardPayment';
import { useFundingIntegration } from '@/hooks/useFundingIntegration';
import { toast } from 'sonner';

interface PaymentMethodStepProps {
  data: { paymentMethod?: string; amount?: string; recipient?: unknown };
  onNext: (data?: Record<string, unknown>) => void;
  onBack: () => void;
}

export function PaymentMethodStep({ data, onNext, onBack }: PaymentMethodStepProps) {
  const [selectedMethod, setSelectedMethod] = useState(data.paymentMethod || 'stellar');
  const [showStripePayment, setShowStripePayment] = useState(false);
  const [cardPayment, setCardPayment] = useState<{
    clientSecret: string; paymentIntentId: string; orderId: string; amountCents: number;
  } | null>(null);
  const [confirmation, setConfirmation] = useState<'verifying' | 'pending' | 'review' | null>(null);
  const confirmationStarted = useRef(false);
  const [providerProcessing, setProviderProcessing] = useState(false);
  const providerBusy = useRef(false);
  
  const { createPaymentIntent, processPayment, isProcessing } = useFundingIntegration();

  const handleNext = async () => {
    if (selectedMethod === 'card') {
      await handleCardPayment();
    } else {
      // For Stellar payments, proceed directly
      onNext({ 
        paymentMethod: selectedMethod, 
        status: 'ready_to_process',
        amount: data.amount,
        recipient: data.recipient
      });
    }
  };

  const handleCardPayment = async () => {
    if (confirmationStarted.current) return;
    try {
      const amount = Number(data.amount);
      const amountCents = Math.round(amount * 100);
      if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
        toast.error('Enter a valid payment amount');
        return;
      }
      const paymentIntent = await createPaymentIntent(amountCents);
      if (paymentIntent?.clientSecret && paymentIntent.paymentIntentId && paymentIntent.orderId) {
        setCardPayment({ ...paymentIntent, amountCents });
        setShowStripePayment(true);
      }
    } catch {
      toast.error('Failed to initialize card payment');
    }
  };

  const handlePaymentSuccess = async () => {
    if (confirmationStarted.current) return;
    confirmationStarted.current = true;
    setShowStripePayment(false);
    setConfirmation('verifying');
    if (!cardPayment) {
      setConfirmation('review');
      return;
    }
    try {
      const result = await processPayment(cardPayment.paymentIntentId, cardPayment.orderId, cardPayment.amountCents);
      setConfirmation(result?.paymentConfirmed && result.status === 'pending_settlement' ? 'pending' : 'review');
    } catch {
      setConfirmation('review');
    }
  };

  const handlePaymentError = (error: string) => {
    toast.error(error);
  };

  if (confirmation) {
    return (
      <div className="p-6 space-y-3" role="status" aria-live="polite">
        <h3 className="text-xl font-semibold text-white">
          {confirmation === 'verifying' ? 'Verifying payment' : confirmation === 'pending' ? 'Payment received — settlement pending' : 'Payment needs verification'}
        </h3>
        <p className="text-white/70">
          {confirmation === 'pending'
            ? 'Your payment is confirmed, but funds have not been credited yet. Do not make another payment.'
            : 'Your card payment was submitted. Do not pay again while its status is being checked.'}
        </p>
        {confirmation === 'review' && <p className="text-white/70">Contact support with your order reference.</p>}
        {cardPayment && <p className="text-white/70">Order reference: {cardPayment.orderId}</p>}
      </div>
    );
  }

  if (showStripePayment && cardPayment) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="p-6"
      >
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-semibold text-white">Complete Payment</h3>
          <Button
            variant="ghost"
            size="sm"
            disabled={providerProcessing}
            onClick={() => { if (!providerBusy.current) setShowStripePayment(false); }}
            className="text-white/70 hover:text-white"
          >
            Back
          </Button>
        </div>
        
        <StripeCardPaymentWrapper
          clientSecret={cardPayment.clientSecret}
          amount={cardPayment.amountCents / 100}
          currency="usd"
          onSuccess={handlePaymentSuccess}
          onProcessingChange={busy => { providerBusy.current = busy; setProviderProcessing(busy); }}
          onPending={() => {
            confirmationStarted.current = true;
            setShowStripePayment(false);
            setConfirmation('review');
          }}
          onError={handlePaymentError}
        />
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="p-6 space-y-6"
    >
      <div className="text-center">
        <h3 className="text-xl font-semibold text-white mb-2">Choose Payment Method</h3>
        <p className="text-white/70">How would you like to complete this payment?</p>
        {data.amount && (
          <p className="text-2xl font-bold text-white mt-2">
            ${parseFloat(data.amount).toFixed(2)}
          </p>
        )}
      </div>

      <PaymentMethodSelector
        selectedMethod={selectedMethod}
        onMethodSelect={setSelectedMethod}
      />

      <div className="flex justify-between pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          className="bg-white/10 border-white/20 text-white hover:bg-white/20"
        >
          Back
        </Button>
        <Button
          onClick={handleNext}
          disabled={isProcessing}
          className="bg-primary hover:bg-primary/90 text-white"
        >
          {isProcessing ? 'Processing...' : selectedMethod === 'card' ? 'Pay with Card' : 'Continue'}
        </Button>
      </div>
    </motion.div>
  );
}