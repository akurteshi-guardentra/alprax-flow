import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { CodeImage } from '@/components/app/CodeImage';
import { Actions, AppButton, Line, Note, RoundIcon, Screen, TextField } from '@/components/app/ui';
import { supabase } from '@/integrations/supabase/client';
import { newRecoveryCode } from '@/lib/auth/recovery-code';
import { t } from '@/lib/language';
import { copyText } from '@/lib/share';

type Step =
  | { name: 'loading' | 'failed' | 'off' }
  | { name: 'on' | 'turn-off'; factorId: string }
  /** factorId is there when sign-in codes are already on and only the recovery code is new. */
  | { name: 'recovery'; code: string; factorId?: string }
  | { name: 'scan' | 'code'; factorId: string; uri: string; secret: string };

const { mfa } = supabase.auth;

const Setup2FA = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>({ name: 'loading' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  const load = useCallback(async () => {
    const { data, error } = await mfa.listFactors();
    if (error) return setStep({ name: 'failed' });
    const app = data.totp.find(factor => factor.status === 'verified');
    setStep(app ? { name: 'on', factorId: app.id } : { name: 'off' });
  }, []);
  useEffect(() => { load().catch(() => setStep({ name: 'failed' })); }, [load]);

  /** One thing at a time. Whatever goes wrong, the screen stays as it is. */
  const run = async (task: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try { await task(); }
    catch { toast.error(t("That didn't work. Please try again.")); }
    finally { working.current = false; setBusy(false); }
  };

  // The recovery code comes first, so nobody can turn this on without having one.
  const showRecovery = (factorId?: string) => run(async () => setStep({ name: 'recovery', code: await newRecoveryCode(supabase), factorId }));

  const showScan = () => run(async () => {
    // Leftovers of a setup that was never finished.
    const { data: before, error: listError } = await mfa.listFactors();
    if (listError) throw listError;
    for (const factor of before.all) {
      if (factor.factor_type !== 'totp' || factor.status === 'verified') continue;
      const { error } = await mfa.unenroll({ factorId: factor.id });
      if (error) throw error;
    }
    const { data, error } = await mfa.enroll({ factorType: 'totp', issuer: 'Alprax' });
    if (error) throw error;
    setCode('');
    setStep({ name: 'scan', factorId: data.id, uri: data.totp.uri, secret: data.totp.secret });
  });

  /** True when the code from the app is right. Says so when it isn't. */
  const check = async (factorId: string) => {
    const { error } = await mfa.challengeAndVerify({ factorId, code });
    setCode('');
    if (!error) return true;
    if (error.code !== 'mfa_verification_failed') throw error;
    toast.error(t('That code is not right. Check your authenticator app and try again.'));
    return false;
  };
  const turnOn = (event: FormEvent, factorId: string) => {
    event.preventDefault();
    void run(async () => {
      if (!await check(factorId)) return;
      setStep({ name: 'on', factorId });
      toast.success(t('Sign-in codes are on'));
    });
  };
  const turnOff = (event: FormEvent, factorId: string) => {
    event.preventDefault();
    void run(async () => {
      if (!await check(factorId)) return;
      const { error } = await mfa.unenroll({ factorId });
      if (error) throw error;
      setStep({ name: 'off' });
      toast.success(t('Sign-in codes are off'));
      await supabase.auth.refreshSession(); // Otherwise this device asks for a code until the next refresh.
    });
  };

  const codeField = (hint: string) => (
    <TextField className="ax-code" label={t('6-digit code')} hint={hint} value={code} onChange={event => setCode(event.target.value.replace(/[^0-9]/g, ''))}
      maxLength={6} pattern="[0-9]*" inputMode="numeric" autoComplete="one-time-code" required />
  );
  const safety = () => navigate('/profile/safety');

  if (step.name === 'recovery') {
    const { factorId } = step;
    return (
      <Screen top={factorId ? undefined : t('Step {step} of {total}', { step: 1, total: 3 })} title={t('Write down your recovery code')} sub={t('It gets you back in if you lose your phone.')} onBack={() => setStep(factorId ? { name: 'on', factorId } : { name: 'off' })}>
        <p data-recovery-code className="select-all rounded-2xl border-2 border-app-line bg-white px-2 py-4 text-center font-mono text-[min(5vw,20px)] font-bold leading-relaxed text-[#3b1a3f]">{step.code}</p>
        <Note className="mt-4" title={t('We can show it only this once')}>{t('Keep it on paper or in a password manager, not only on this phone.')}{factorId && ` ${t('A recovery code you had before no longer works.')}`}</Note>
        <Actions>
          <AppButton disabled={busy} onClick={() => factorId ? setStep({ name: 'on', factorId }) : void showScan()}>{t("I've written it down")}</AppButton>
          <AppButton tone="secondary" onClick={() => void copyText(step.code, t('Recovery code copied'))}>{t('Copy the code')}</AppButton>
        </Actions>
      </Screen>
    );
  }
  if (step.name === 'scan') return (
    <Screen top={t('Step {step} of {total}', { step: 2, total: 3 })} title={t('Add Alprax to your sign-in app')} sub={<span className="ax-spare">{t('For example Google Authenticator, Microsoft Authenticator or Apple Passwords.')}</span>} onBack={() => setStep({ name: 'off' })}>
      <CodeImage value={step.uri} label={t('Code for your sign-in app')} />
      <p className="mt-2 text-center text-[15px] text-app-muted">{t('Scan this with the app. Is the app on this phone? Then open it or copy the key.')}</p>
      <p data-setup-key className="mt-1 select-all break-all text-center font-mono text-[min(3.6vw,14px)]">{step.secret}</p>
      <Actions>
        <div className="grid grid-cols-2 gap-3">
          <a href={step.uri} className="ax-btn soft">{t('Open app')}</a>
          <AppButton tone="secondary" onClick={() => void copyText(step.secret, t('Key copied'))}>{t('Copy the key')}</AppButton>
        </div>
        <AppButton onClick={() => setStep({ ...step, name: 'code' })}>{t('Continue')}</AppButton>
      </Actions>
    </Screen>
  );
  if (step.name === 'code') return (
    <Screen top={t('Step {step} of {total}', { step: 3, total: 3 })} title={t('Enter your code')} onBack={() => setStep({ ...step, name: 'scan' })}>
      <form onSubmit={event => turnOn(event, step.factorId)}>
        {codeField(t('Type the code that the app shows for Alprax.'))}
        <Actions><AppButton type="submit" disabled={busy || code.length !== 6}>{busy ? t('Checking…') : t('Turn on sign-in codes')}</AppButton></Actions>
      </form>
    </Screen>
  );
  if (step.name === 'turn-off') return (
    <Screen title={t('Turn off sign-in codes?')} sub={t('Your password alone will be enough to sign in.')} onBack={() => setStep({ name: 'on', factorId: step.factorId })}>
      <form onSubmit={event => turnOff(event, step.factorId)}>
        {codeField(t('Open your sign-in app to see it.'))}
        <Actions><AppButton type="submit" disabled={busy || code.length !== 6}>{busy ? t('Checking…') : t('Turn off')}</AppButton></Actions>
      </form>
    </Screen>
  );
  if (step.name === 'on') return (
    <Screen title={t('Sign-in codes are on')} onBack={safety}>
      <div className="flex items-center gap-3.5 py-2">
        <Line lead={<RoundIcon icon={ShieldCheck} done />} title={t('Your account is better protected')} detail={t('We ask for a code from your app each time you sign in.')} />
      </div>
      <Actions>
        <AppButton tone="secondary" disabled={busy} onClick={() => void showRecovery(step.factorId)}>{t('Get a new recovery code')}</AppButton>
        <AppButton tone="secondary" disabled={busy} onClick={() => { setCode(''); setStep({ name: 'turn-off', factorId: step.factorId }); }}>{t('Turn off sign-in codes')}</AppButton>
      </Actions>
    </Screen>
  );
  if (step.name === 'off') return (
    <Screen title={t('Protect your account with a code')} onBack={safety}>
      <p>{t("Each time you sign in, we ask for your password and a code from an app on your phone. Someone who finds out your password still can't get in.")}</p>
      <p className="mt-3 text-app-muted">{t('It takes about two minutes. Have pen and paper ready.')}</p>
      <Actions><AppButton disabled={busy} onClick={() => void showRecovery()}>{t('Set it up')}</AppButton></Actions>
    </Screen>
  );
  return (
    <Screen title={t('Sign-in codes')} onBack={safety}>
      {step.name === 'loading' ? <p role="status">{t('Loading…')}</p> : <>
        <p role="alert">{t("We can't show this right now. Please try again in a moment.")}</p>
        <Actions><AppButton onClick={() => { setStep({ name: 'loading' }); load().catch(() => setStep({ name: 'failed' })); }}>{t('Try again')}</AppButton></Actions>
      </>}
    </Screen>
  );
};

export default Setup2FA;
