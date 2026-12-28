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

const Signup = () => {
  const navigate = useNavigate();
  const [form, setForm] = useState({ country: '', firstName: '', lastName: '', email: '', password: '' });
  const [isLoading, setIsLoading] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [field]: event.target.value }));
  const toLogin = () => {
    const next = getNextParam();
    navigate(next ? withNext('/login', next) : '/login');
  };

  const handleSignUp = async (event: FormEvent) => {
    event.preventDefault();
    const firstName = form.firstName.trim(), lastName = form.lastName.trim(), email = form.email.trim();
    if (!form.country || !firstName || !lastName || !email || !form.password) {
      toast.error(t('Please fill in all fields'));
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
  return (
    <Screen title={t('Create your account')} onBack={() => navigate('/welcome')}>
      <form onSubmit={handleSignUp}>
        <div className="space-y-4">
          <SelectField label={t('Where do you live?')} value={form.country} onChange={set('country')} autoComplete="country" required>
            <option value="" disabled>{t('Choose a country')}</option>
            {SIGNUP_COUNTRIES.map(([code, name]) => <option key={code} value={code}>{t(name)}</option>)}
          </SelectField>
          <div className="grid grid-cols-2 gap-3">
            <TextField label={t('First name')} value={form.firstName} onChange={set('firstName')} autoComplete="given-name" required />
            <TextField label={t('Last name')} value={form.lastName} onChange={set('lastName')} autoComplete="family-name" required />
          </div>
          <TextField label={t('Email')} type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
          <PasswordField label={t('Password')} value={form.password} onChange={set('password')} hint={t('At least {count} characters', { count: MIN_PASSWORD })}
            minLength={MIN_PASSWORD} autoComplete="new-password" required />
        </div>
        <Actions>
          <AppButton type="submit" disabled={isLoading}>{isLoading ? t('Creating account…') : t('Create account')}</AppButton>
          <TextLink onClick={toLogin}>{t('Already have an account? Sign in')}</TextLink>
        </Actions>
      </form>
    </Screen>
  );
};

export default Signup;
