import { useState } from 'react';
import { toast } from 'sonner';
import { useBills } from '@/hooks/useBills';
import { t } from '@/lib/language';
import { countryText } from '@/lib/people-text';
import { Line } from '../app/ui';

/** A switch for each country with bills where the person has family but doesn't live. */
export function BillCountries() {
  const { bills, setCountry } = useBills();
  const [saving, setSaving] = useState(false);
  const change = async (code: string, on: boolean) => {
    if (saving) return;
    setSaving(true);
    try { await setCountry(code, on); }
    catch { toast.error(t("That couldn't be saved. Please try again.")); }
    finally { setSaving(false); }
  };
  return <>{(bills?.countries ?? []).filter(country => !country.home).map(({ code, shown }) => {
    const title = t('I also pay bills in {country}', { country: countryText(code) ?? '' });
    return (
      <div key={code} className="flex items-center gap-3.5">
        <Line lead={null} title={title}
          end={<button type="button" role="switch" aria-checked={shown} aria-label={title} disabled={saving} className="ax-switch" onClick={() => void change(code, !shown)} />} />
      </div>
    );
  })}</>;
}
