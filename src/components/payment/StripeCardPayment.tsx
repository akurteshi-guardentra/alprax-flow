import { useState, useRef } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import {
  Elements,
  CardElement,
  useStripe,
  useElements
} from '@stripe/react-stripe-js';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, CreditCard, CheckCircle, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

const stripePromise = loadStripe('pk_test_TYooMQauvdEDq54NiTphI7jx');

interface StripeCardPaymentProps {
  clientSecret: string;
  amount: number;
  currency: string;
  onSuccess: () => void;
  onError: (error: string) => void;
  onPending?: () => void;
  onProcessingChange?: (processing: boolean) => void;
}

function StripeCardPayment(props: StripeCardPaymentProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [error, setError] = useState<string>('');
  const [processing, setProcessing] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!stripe || !elements || submitted.current) return;
    submitted.current = true;
    setProcessing(true);
    props.onProcessingChange?.(true);
    setError('');
    let confirmationStarted = false;
    const holdForReview = () => {
      setPending(true);
      setError('Payment status needs verification. Do not pay again.');
      props.onPending?.();
    };
    try {
      const cardElement = elements.getElement(CardElement);
      if (!cardElement) {
        setError('Card element not found');
        return;
      }
      const { error: methodError, paymentMethod } = await stripe.createPaymentMethod({
        type: 'card', card: cardElement,
      });
      if (methodError || !paymentMethod) {
        setError(methodError?.message || 'Payment method creation failed');
        return;
      }
      confirmationStarted = true;
      const { error: confirmError, paymentIntent } = await stripe.confirmCardPayment(
        props.clientSecret, { payment_method: paymentMethod.id },
      );
      if (!confirmError && paymentIntent?.status === 'succeeded') {
        setSucceeded(true);
        toast.success('Card payment confirmed');
        props.onSuccess();
      } else {
        // A failed response does not prove that no charge occurred.
        holdForReview();
      }
    } catch {
      if (confirmationStarted) holdForReview();
      else setError('Unable to prepare the card. Please try again.');
    } finally {
      if (!confirmationStarted) submitted.current = false;
      setProcessing(false);
      props.onProcessingChange?.(false);
    }
  };

  const formatCurrency = (amount: number, currency: string) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format(amount);
  };

  return (
    <Card className="w-full max-w-md mx-auto">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCard className="w-5 h-5" />
          Complete Payment
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="text-center">
          <div className="text-2xl font-bold">
            {formatCurrency(props.amount, props.currency)}
          </div>
          <div className="text-sm text-muted-foreground">
            Secure payment powered by Stripe
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {succeeded && (
          <Alert className="border-green-200 bg-green-50">
            <CheckCircle className="h-4 w-4 text-green-600" />
            <AlertDescription className="text-green-800">
              Payment completed successfully!
            </AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">Card details</label>
            <div className="p-3 border border-input rounded-md bg-background">
              <CardElement
                options={{
                  style: {
                    base: {
                      fontSize: '16px',
                      color: 'hsl(var(--foreground))',
                      '::placeholder': {
                        color: 'hsl(var(--muted-foreground))',
                      },
                    },
                  },
                }}
              />
            </div>
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={!stripe || processing || succeeded || pending}
          >
            {processing ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Processing...
              </>
            ) : succeeded ? (
              <>
                <CheckCircle className="w-4 h-4 mr-2" />
                Payment Complete
              </>
            ) : (
              pending ? 'Payment verification pending' : `Pay ${formatCurrency(props.amount, props.currency)}`
            )}
          </Button>
        </form>

        <div className="text-xs text-muted-foreground text-center">
          Your payment information is encrypted and secure
        </div>
      </CardContent>
    </Card>
  );
}

// Wrapper component with Elements provider
export function StripeCardPaymentWrapper(props: StripeCardPaymentProps) {
  return (
    <Elements stripe={stripePromise}>
      <StripeCardPayment {...props} />
    </Elements>
  );
}