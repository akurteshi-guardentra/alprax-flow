import type { FormEvent } from 'react';
import { Actions, AppButton, TextField } from '@/components/app/ui';

interface TwoFactorFormProps {
  twoFactorCode: string;
  setTwoFactorCode: (code: string) => void;
  isLoading: boolean;
  onSubmit: (e: FormEvent) => Promise<void>;
}

export const TwoFactorForm = ({ twoFactorCode, setTwoFactorCode, isLoading, onSubmit }: TwoFactorFormProps) => (
  <form onSubmit={onSubmit}>
    <TextField className="ax-code" label="6-digit code" hint="Open your sign-in app to see it." value={twoFactorCode} onChange={event => setTwoFactorCode(event.target.value.replace(/[^0-9]/g, ''))}
      maxLength={6} pattern="[0-9]*" inputMode="numeric" autoComplete="one-time-code" required />
    <Actions><AppButton type="submit" disabled={isLoading || twoFactorCode.length !== 6}>{isLoading ? 'Checking…' : 'Continue'}</AppButton></Actions>
  </form>
);
