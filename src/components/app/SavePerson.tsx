import { useState } from 'react';
import { Check } from 'lucide-react';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import { isAccountAddress } from '@/lib/stellar/address';
import { t } from '@/lib/language';
import { AppButton, Avatar, Line, RoundIcon } from './ui';

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** On the receipt right after sending: keep this person, so next time only their name has to be picked. */
export function SavePerson({ person }: { person: unknown }) {
  const { recipients, recipientsError, addRecipient, isAdding } = useFavoriteRecipients();
  const [asked, setAsked] = useState(false);
  const { name, country, address, currency } = (person ?? {}) as Record<string, unknown>;
  if (!text(name) || !isAccountAddress(address) || !recipients || recipientsError) return null;
  const saved = recipients.some(known => known.stellar_address === address);
  if (saved && !asked) return null; // They were in the list before.
  return (
    <div className="mt-2 flex items-center gap-3.5 py-2">
      <Line lead={saved ? <RoundIcon icon={Check} done /> : <Avatar name={text(name)} />} title={text(name)} detail={saved ? t('In your people') : t('Save them for next time')}
        end={!saved && <AppButton tone="secondary" disabled={isAdding} aria-label={t('Save {name}', { name: text(name) })} className="!w-auto !min-h-11 !px-5 !text-[15px]"
          onClick={() => { setAsked(true); addRecipient({ recipient_name: text(name), stellar_address: address, country: text(country), currency: currency === 'USD' ? 'USD' : 'EUR' }); }}>
          {isAdding ? t('Saving…') : t('Save')}
        </AppButton>} />
    </div>
  );
}
