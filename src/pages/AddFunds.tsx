import { CreditCard, Landmark, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, Line, Note, RoundIcon, Screen } from '@/components/app/ui';
import { MoreTestMoney } from '@/components/app/MoreTestMoney';
import { t, type Text } from '@/lib/language';
import { eurosEnabled } from '@/services/stellar/euro-config';

const ways: { icon: LucideIcon; title: Text; detail: Text }[] = [
  { icon: Landmark, title: 'Bank transfer', detail: 'From your own bank account' },
  { icon: CreditCard, title: 'Debit card', detail: 'Visa or Mastercard' },
];

/** Nobody can pay in until a payment partner is connected. The dev site gives out test money. */
const AddFunds = () => {
  const navigate = useNavigate();
  return (
    <Screen title={t('Add money')} sub={t('Choose how you want to pay in.')} onBack={() => navigate('/dashboard')}>
      <ul>
        {ways.map(({ icon, title, detail }) => (
          <li key={title} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-2">
            <Line lead={<RoundIcon icon={icon} />} title={t(title)} detail={t(detail)} end={<span className="shrink-0 max-sm:basis-full max-sm:pl-[66px]"><span className="inline-block rounded-full bg-app-soft px-3 py-1.5 text-sm font-semibold">{t('Not open yet')}</span></span>} />
          </li>
        ))}
      </ul>
      {eurosEnabled ? <MoreTestMoney /> : <>
        <Note role="status" title={t("You can't add money yet")} className="mt-3">{t("No payment can be started from this screen. When it opens, you'll see the full cost and how long it takes before you pay.")}</Note>
        <Actions><AppButton onClick={() => navigate('/dashboard')}>{t('Go to Home')}</AppButton></Actions>
      </>}
    </Screen>
  );
};

export default AddFunds;
