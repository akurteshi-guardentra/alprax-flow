import { UnifiedLayout } from '@/components/layout/UnifiedLayout';
import { PaymentMethodSelector } from '@/components/payment/PaymentMethodSelector';
import { useNavigate } from 'react-router-dom';

const AddFunds = () => {
  const navigate = useNavigate();
  return (
    <UnifiedLayout showBackButton onBack={() => navigate('/dashboard')} title="Add Funds">
      <div className="max-w-2xl mx-auto">
        <PaymentMethodSelector selected="" amount={0} onSelect={() => {}} onPaymentComplete={() => {}} />
      </div>
    </UnifiedLayout>
  );
};

export default AddFunds;
