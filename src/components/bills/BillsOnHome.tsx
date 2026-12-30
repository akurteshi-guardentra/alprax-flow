import { useState } from 'react';
import { ChevronRight, ReceiptText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useBills } from '@/hooks/useBills';
import { t } from '@/lib/language';
import { countryText } from '@/lib/people-text';
import { AppButton, Line, Note, RoundIcon } from '../app/ui';

/** On Home, only for people whose country has bills: the way in, or once the question whether they have family there. */
export function BillsOnHome() {
  const { bills, setCountry } = useBills();
  const [saving, setSaving] = useState(false);
  if (!bills) return null;
  if (bills.companies.length > 0) {
    const waiting = bills.saved.filter(bill => !bill.done).length;
    return (
      <Link to="/bills" className="ax-row mb-3">
        <Line lead={<RoundIcon icon={ReceiptText} />} title={t('Pay a bill')}
          detail={waiting > 0 ? t('Saved bills not paid this month: {count}', { count: waiting }) : t('Electricity, water and more')}
          end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
      </Link>
    );
  }
  const asked = bills.countries.find(country => country.ask);
  if (!asked) return null;
  const answer = async (wanted: boolean) => {
    if (saving) return;
    setSaving(true);
    try { await setCountry(asked.code, wanted); }
    catch { toast.error(t("That couldn't be saved. Please try again.")); }
    finally { setSaving(false); }
  };
  return (
    <Note className="mb-4" title={t('Do you pay bills for family in {country}?', { country: countryText(asked.code) ?? '' })}>
      {t('We can show you electricity, water and other bills there.')}
      <span className="mt-3 flex gap-3">
        <AppButton className="!min-h-11 !w-auto !px-5 !text-[15px]" disabled={saving} onClick={() => void answer(true)}>{t('Yes, show them')}</AppButton>
        <AppButton tone="lift" className="!min-h-11 !w-auto !px-5 !text-[15px]" disabled={saving} onClick={() => void answer(false)}>{t('No, thanks')}</AppButton>
      </span>
    </Note>
  );
}
