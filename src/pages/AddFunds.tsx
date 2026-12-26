import { CreditCard, Landmark } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, Line, Note, RoundIcon, Screen } from '@/components/app/ui';

const ways = [
  { icon: Landmark, title: 'Bank transfer', detail: 'From your own bank account' },
  { icon: CreditCard, title: 'Debit card', detail: 'Visa or Mastercard' },
];

/** Nothing here can start a payment until a payment partner is connected. */
const AddFunds = () => {
  const navigate = useNavigate();
  return (
    <Screen title="Add money" sub="Choose how you want to pay in." onBack={() => navigate('/dashboard')}>
      <ul>
        {ways.map(({ icon, title, detail }) => (
          <li key={title} className="flex items-center gap-3.5 py-2">
            <Line lead={<RoundIcon icon={icon} />} title={title} detail={detail} end={<span className="shrink-0 rounded-full bg-app-soft px-3 py-1.5 text-sm font-semibold">Not open yet</span>} />
          </li>
        ))}
      </ul>
      <Note role="status" title="You can't add money yet" className="mt-3">No payment can be started from this screen. When it opens, you'll see the full cost and how long it takes before you pay.</Note>
      <Actions><AppButton onClick={() => navigate('/dashboard')}>Go to Home</AppButton></Actions>
    </Screen>
  );
};

export default AddFunds;
