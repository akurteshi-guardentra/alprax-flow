import { useState } from 'react';
import { OctagonPause } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { dateText, t } from '@/lib/language';
import { formatMoney } from '@/lib/transfer-display';
import { Actions, AppButton, Line, Note, RoundIcon, Screen, TextField, TextLink } from './ui';

interface Controls {
  open: boolean; payment_cents: number; day_cents: number;
  changes: { at: string; by: string | null; note: string; open: boolean; payment_cents: number; day_cents: number }[];
}
const euros = (cents: number) => formatMoney(cents / 100, 'EUR');

/** The server answers and changes these only for a reviewer who signed in with a code. */
export function usePaymentControls(allowed: boolean) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = ['payment-controls', user?.id];
  const { data, isError, refetch } = useQuery({
    queryKey, enabled: allowed && !!user?.id, retry: 1, staleTime: 0, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('payment_controls');
      if (error || typeof (data as { open?: unknown } | null)?.open !== 'boolean') throw new Error('Controls unavailable');
      return data as unknown as Controls;
    },
  });
  const change = async (next: Pick<Controls, 'open' | 'payment_cents' | 'day_cents'>, note: string) => {
    const { error } = await supabase.rpc('change_payment_controls', { p_open: next.open, p_payment_cents: next.payment_cents, p_day_cents: next.day_cents, p_note: note });
    await queryClient.invalidateQueries({ queryKey });
    if (error) throw new Error('Change not saved');
  };
  return { controls: data, failed: isError, retry: refetch, change };
}

/** Whole euros as cents, or 0 when it isn't a usable limit. */
const toCents = (text: string) => (/^[1-9]\d{0,6}$/.test(text.trim()) ? Number(text.trim()) * 100 : 0);

/** Stops every new payment, and sets how much one person can send. */
export function PaymentControls({ onBack }: { onBack: () => void }) {
  const { controls, failed, retry, change } = usePaymentControls(true);
  const [payment, setPayment] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState(false);

  if (!controls) return (
    <Screen nav wide title={t('Limits and emergency stop')} onBack={onBack}>
      {failed ? <Note role="alert" title={t("We can't show this right now")}><TextLink onClick={() => void retry()}>{t('Try again')}</TextLink></Note> : <p role="status">{t('Loading…')}</p>}
    </Screen>
  );
  const shown = { payment: payment ?? String(controls.payment_cents / 100), day: day ?? String(controls.day_cents / 100) };
  const limits = { payment_cents: toCents(shown.payment), day_cents: toCents(shown.day) };
  const changed = limits.payment_cents !== controls.payment_cents || limits.day_cents !== controls.day_cents;
  const save = async (next: Parameters<typeof change>[0]) => {
    setSaving(true);
    setProblem(false);
    try { await change(next, note.trim()); setNote(''); setPayment(null); setDay(null); } catch { setProblem(true); }
    setSaving(false);
  };
  const ready = !!note.trim() && !saving;
  return (
    <Screen nav wide title={t('Limits and emergency stop')} onBack={onBack}>
      <Note role="status" title={controls.open ? t('Sending is on') : t('Sending is stopped for everyone')}>
        {controls.open ? t('Stopping blocks every new payment at once. Payments that are already on their way still finish.') : t('Nobody can send money until you start it again.')}
      </Note>
      <TextField className="mt-5" label={t('Why do you change this?')} hint={t('This is kept with the change.')} maxLength={500} value={note} onChange={event => setNote(event.target.value)} />
      <Actions>
        {/* The limits that are saved stay as they are, whatever is typed below. */}
        <AppButton disabled={!ready} onClick={() => void save({ ...controls, open: !controls.open })}>{controls.open ? t('Stop all sending') : t('Start sending again')}</AppButton>
      </Actions>
      <h2 className="mb-3 mt-6">{t('How much one person can send')}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label={t('At a time, in euros')} inputMode="numeric" value={shown.payment} onChange={event => setPayment(event.target.value)} />
        <TextField label={t('In 24 hours, in euros')} inputMode="numeric" value={shown.day} onChange={event => setDay(event.target.value)} />
      </div>
      {problem && <Note role="alert" className="mt-3" title={t("That didn't work")}>{t('Your change was not saved. Please try again.')}</Note>}
      <Actions>
        <AppButton tone="secondary" disabled={!ready || !changed || !limits.payment_cents || !limits.day_cents} onClick={() => void save({ open: controls.open, ...limits })}>{t('Save the limits')}</AppButton>
      </Actions>
      {controls.changes.length > 0 && <>
        <h2 className="mb-1 mt-6">{t('Changes')}</h2>
        <ul>{controls.changes.map(item => (
          <li key={item.at} className="flex items-center gap-3.5 py-2">
            <Line lead={null} title={item.open ? t('Sending on, {payment} at a time, {day} a day', { payment: euros(item.payment_cents), day: euros(item.day_cents) }) : t('Sending stopped')}
              detail={`${item.note} · ${item.by ?? ''} · ${dateText(new Date(item.at), 'time')}`} />
          </li>
        ))}</ul>
      </>}
    </Screen>
  );
}

export const ControlsIcon = () => <RoundIcon icon={OctagonPause} />;
