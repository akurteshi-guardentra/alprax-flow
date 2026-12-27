import { useState, type FormEvent } from 'react';
import { Actions, AppButton, TextField, TextLink } from '@/components/app/ui';
import { t } from '@/lib/language';

interface TwoFactorFormProps {
  /** Six digits from the app, or the longer recovery code. */
  twoFactorCode: string;
  setTwoFactorCode: (code: string) => void;
  isLoading: boolean;
  onSubmit: (e: FormEvent) => Promise<void>;
}

export const TwoFactorForm = ({ twoFactorCode, setTwoFactorCode, isLoading, onSubmit }: TwoFactorFormProps) => {
  const [lostApp, setLostApp] = useState(false);
  const change = () => { setTwoFactorCode(''); setLostApp(value => !value); };
  return (
    <form onSubmit={onSubmit}>
      {lostApp ? (
        <TextField key="recovery" label={t('Recovery code')} hint={t('You wrote it down when you set up sign-in codes. It turns them off, so you can set them up again on your new phone.')} value={twoFactorCode} onChange={event => setTwoFactorCode(event.target.value)}
          minLength={20} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
      ) : (
        <TextField key="app" className="ax-code" label={t('6-digit code')} hint={t('Open your sign-in app to see it.')} value={twoFactorCode} onChange={event => setTwoFactorCode(event.target.value.replace(/[^0-9]/g, ''))}
          maxLength={6} pattern="[0-9]*" inputMode="numeric" autoComplete="one-time-code" required />
      )}
      <Actions>
        <AppButton type="submit" disabled={isLoading || (lostApp ? twoFactorCode.trim().length < 20 : twoFactorCode.length !== 6)}>{isLoading ? t('Checking…') : t('Continue')}</AppButton>
        <TextLink disabled={isLoading} onClick={change}>{lostApp ? t('Use the code from my app') : t("I don't have my app anymore")}</TextLink>
      </Actions>
    </form>
  );
};
