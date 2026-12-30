import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Actions, AppButton, PasswordField, Screen, SelectField, TextField, TextLink } from '@/components/app/ui';
import { supabase } from '@/integrations/supabase/client';
import { ConfirmEmail } from '@/components/auth/ConfirmEmail';
import { SIGNUP_COUNTRIES } from '@/lib/constants/countries';
import { MIN_PASSWORD } from '@/lib/auth/password';
import { afterConfirming, getNextParam, withNext } from '@/lib/next-redirect';
import { currentLanguage, serverText, t } from '@/lib/language';

const STEPS = 4;

const Signup = () => {
  const navigate = useNavigate();
  const [form, setForm] = useState({ country: '', firstName: '', lastName: '', email: '', password: '' });
  const [step, setStep] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [field]: event.target.value }));
  const toLogin = () => {
    const next = getNextParam();
    navigate(next ? withNext('/login', next) : '/login');
  };

  const handleNext = async (event: FormEvent) => {
    event.preventDefault();
    const firstName = form.firstName.trim(), lastName = form.lastName.trim(), email = form.email.trim();
    if ([form.country, firstName && lastName, email, form.password].slice(0, step).some(value => !value)) {
      toast.error(t('Please fill in all fields'));
      return;
    }
    if (step < STEPS) {
      setStep(step + 1);
      return;
    }
    if (form.password.length < MIN_PASSWORD) {
      toast.error(t('Choose a password with at least {count} characters', { count: MIN_PASSWORD }));
      return;
    }
    try {
      setIsLoading(true);
      const { data, error } = await supabase.auth.signUp({
        email,
        password: form.password,
        options: {
          emailRedirectTo: afterConfirming(),
          data: { first_name: firstName, last_name: lastName, country: form.country, language: currentLanguage() },
        },
      });
      if (error) throw error;
      if (data.user) {
        if (data.session) navigate(getNextParam() ?? '/dashboard');
        else setSentTo(email);
      }
    } catch (error) {
      toast.error(serverText(error, 'We could not create your account. Please try again.'));
    } finally {
      setIsLoading(false);
    }
  };

  if (sentTo) return <ConfirmEmail email={sentTo} onBack={toLogin} />;
  const title = [t('Where do you live?'), t("What's your name?"), t("What's your email?"), t('Choose a password')][step - 1];
  return (
    <Screen top={<p>{t('Step {step} of {total}', { step, total: STEPS })}</p>} title={title} sub={step === 1 ? t('Create your account') : undefined}
      onBack={() => step > 1 ? setStep(step - 1) : navigate('/welcome')}>
      {/* Each step starts in its first field, so the phone's keyboard stays open in between. */}
      <form key={step} onSubmit={handleNext}>
        {step === 1 && (
          <SelectField label={t('Country')} value={form.country} onChange={set('country')} autoComplete="country" required>
            <option value="" disabled>{t('Choose a country')}</option>
            {SIGNUP_COUNTRIES.map(([code, name]) => <option key={code} value={code}>{t(name)}</option>)}
          </SelectField>
        )}
        {step === 2 && (
          <div className="grid grid-cols-2 gap-3">
            <TextField autoFocus label={t('First name')} value={form.firstName} onChange={set('firstName')} autoComplete="given-name" enterKeyHint="next" required />
            <TextField label={t('Last name')} value={form.lastName} onChange={set('lastName')} autoComplete="family-name" enterKeyHint="next" required />
          </div>
        )}
        {step === 3 && <TextField autoFocus label={t('Email')} type="email" value={form.email} onChange={set('email')} autoComplete="email" enterKeyHint="next" required />}
        {step === 4 && <>
          {/* Tells password managers which account the new password belongs to. */}
          <input type="email" autoComplete="username" value={form.email} readOnly hidden />
          <PasswordField autoFocus label={t('Password')} value={form.password} onChange={set('password')} hint={t('At least {count} characters', { count: MIN_PASSWORD })}
            minLength={MIN_PASSWORD} autoComplete="new-password" required />
        </>}
        <Actions>
          <AppButton type="submit" disabled={isLoading}>{step < STEPS ? t('Continue') : isLoading ? t('Creating account…') : t('Create account')}</AppButton>
          {step === 1 && <TextLink onClick={toLogin}>{t('Already have an account? Sign in')}</TextLink>}
          {step === 1 && <TextLink onClick={() => navigate('/privacy')}>{t('How we treat your data')}</TextLink>}
        </Actions>
      </form>
    </Screen>
  );
};

export default Signup;
