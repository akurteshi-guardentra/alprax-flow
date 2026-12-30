import { useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Actions, AppButton, Line, Note, RoundIcon, Screen, TextLink } from '@/components/app/ui';
import { useBills } from '@/hooks/useBills';
import { billIcon, billMonth, billName, BILL_TEST_CODES } from '@/lib/bills';
import type { BillPayment } from '@/lib/read-bills';
import { t } from '@/lib/language';
import { countryText } from '@/lib/people-text';
import { formatMoney } from '@/lib/transfer-display';

const Next = <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-app-muted" />;
const stateText = ({ state, period }: BillPayment): string => state === 'confirmed' ? billMonth(period)
  : state === 'returned' ? t('Money returned') : state === 'refused' ? t('Your money is coming back') : t('Not confirmed yet');

/** Paying bills: the ones you saved, the companies, and what you paid. */
const Bills = () => {
  const navigate = useNavigate();
  const { bills, failed, refresh, forget } = useBills();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const kindOf = (company: string) => bills?.companies.find(({ id }) => id === company)?.kind ?? '';
  const remove = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try { await forget(id); } catch { toast.error(t("That couldn't be saved. Please try again.")); } finally { setBusy(false); }
  };
  const countries = [...new Set(bills?.companies.map(({ country }) => country))];

  return (
    <Screen nav title={t('Your bills')} onBack={() => navigate('/dashboard')}>
      {failed ? <>
        <p role="alert">{t("We can't show your bills right now.")}</p>
        <Actions><AppButton onClick={() => void refresh()}>{t('Try again')}</AppButton></Actions>
      </> : !bills ? <p role="status">{t('Loading your bills…')}</p> : <div className="space-y-6">
        {bills.companies.length === 0 && (
          <div>
            <p>{t('We show bills for the country you live in, and for countries where you have family.')}</p>
            {bills.countries.length > 0 && <AppButton tone="secondary" className="mt-4" onClick={() => navigate('/profile/country')}>{t('Choose a country')}</AppButton>}
          </div>
        )}
        {bills.saved.length > 0 && (
          <section aria-labelledby="saved-bills">
            <h2 id="saved-bills" className="mb-1">{t('Saved bills')}</h2>
            <ul>{bills.saved.map(bill => {
              const kind = kindOf(bill.company), line = { title: bill.name, detail: bill.done ? t('Paid this month') : `${billName(kind)}, ${bill.code}` };
              return (
                <li key={bill.id} className={removing ? 'flex items-center gap-3.5 py-2' : undefined}>
                  {removing ? <Line lead={<RoundIcon icon={billIcon(kind)} />} {...line} end={<AppButton tone="secondary" aria-label={t('Remove {name}', { name: bill.name })} disabled={busy} className="!w-auto !min-h-11 !px-4 !text-[15px]" onClick={() => void remove(bill.id)}>{t('Remove')}</AppButton>} />
                    : <button type="button" className="ax-row" onClick={() => navigate(`/bills/pay/${bill.company}`, { state: { code: bill.code } })}>
                      <Line lead={<RoundIcon icon={bill.done ? Check : billIcon(kind)} done={bill.done} />} {...line} end={Next} />
                    </button>}
                </li>
              );
            })}</ul>
            <TextLink onClick={() => setRemoving(value => !value)}>{removing ? t('Done') : t('Remove a bill')}</TextLink>
          </section>
        )}
        {countries.map(country => (
          <section key={country} aria-label={countryText(country)}>
            <h2 className="mb-1">{t('Pay a bill in {country}', { country: countryText(country) ?? '' })}</h2>
            <ul>{bills.companies.filter(company => company.country === country).map(({ id, kind }) => (
              <li key={id}><button type="button" className="ax-row" onClick={() => navigate(`/bills/pay/${id}`)}>
                <Line lead={<RoundIcon icon={billIcon(kind)} />} title={billName(kind)} detail={t('Test company')} end={Next} />
              </button></li>
            ))}</ul>
          </section>
        ))}
        {bills.payments.length > 0 && (
          <section aria-labelledby="paid-bills">
            <h2 id="paid-bills" className="mb-1">{t('Paid lately')}</h2>
            <ul>{bills.payments.slice(0, 10).map(payment => (
              <li key={payment.id}><button type="button" className="ax-row" onClick={() => navigate(`/bills/${payment.id}`)}>
                <Line lead={<RoundIcon icon={billIcon(payment.kind)} />} title={payment.name ?? billName(payment.kind)} detail={stateText(payment)}
                  end={<span className="shrink-0 font-bold tabular-nums">{formatMoney(payment.cents / 100, 'EUR')}</span>} />
              </button></li>
            ))}</ul>
          </section>
        )}
        {bills.companies.length > 0 && (
          <Note title={t('This is a test')}>
            {t("The companies and bills are made up, and you pay with test money. Please don't type in a real customer number. You can try these:")}
            <ul className="mt-2 space-y-1">{BILL_TEST_CODES.map(([code, meaning]) => <li key={code}><span className="font-bold">{code}</span> {t(meaning)}</li>)}</ul>
          </Note>
        )}
      </div>}
    </Screen>
  );
};

export default Bills;
