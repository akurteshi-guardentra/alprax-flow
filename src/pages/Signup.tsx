import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { AppButton, Column, Screen, SelectField, TextField, TopBar } from '@/components/app/ui';
import { supabase } from '@/integrations/supabase/client';
import { absoluteAppUrl } from '@/lib/app-base';
import { SIGNUP_COUNTRIES } from '@/lib/constants/countries';
import { getNextParam, withNext } from '@/lib/next-redirect';

const MIN_PASSWORD = 10;

const Signup = () => {
  const navigate = useNavigate();
  const [form, setForm] = useState({ country: '', firstName: '', lastName: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [field]: event.target.value }));
  const toLogin = () => {
    const next = getNextParam();
    navigate(next ? withNext('/login', next) : '/login');
  };

  const handleSignUp = async (event: FormEvent) => {
    event.preventDefault();
    const firstName = form.firstName.trim(), lastName = form.lastName.trim(), email = form.email.trim();
    if (!form.country || !firstName || !lastName || !email || !form.password) {
      toast.error('Please fill in all fields');
      return;
    }
    if (form.password.length < MIN_PASSWORD) {
      toast.error(`Choose a password with at least ${MIN_PASSWORD} characters`);
      return;
    }
    try {
      setIsLoading(true);
      const { data, error } = await supabase.auth.signUp({
        email,
        password: form.password,
        options: {
          emailRedirectTo: absoluteAppUrl(getNextParam() ?? '/dashboard'),
          data: { first_name: firstName, last_name: lastName, country: form.country },
        },
      });
      if (error) throw error;
      if (data.user) {
        toast.success('Account created. Please check your email to confirm it.');
        if (data.session) navigate(getNextParam() ?? '/dashboard');
        else toLogin();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'We could not create your account. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Screen>
      <TopBar onBack={() => navigate('/welcome')} />
      <Column className="flex flex-1 flex-col pb-[calc(2rem+env(safe-area-inset-bottom))] pt-1">
        <h1 className="mb-5 text-[26px] font-bold tracking-tight">Create your account</h1>
        <form onSubmit={handleSignUp} className="flex flex-1 flex-col justify-between gap-8">
          <div className="space-y-5">
            <SelectField label="Where do you live?" value={form.country} onChange={set('country')} autoComplete="country" required>
              <option value="" disabled>Choose a country</option>
              {SIGNUP_COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </SelectField>
            <div className="grid grid-cols-2 gap-3">
              <TextField label="First name" value={form.firstName} onChange={set('firstName')} autoComplete="given-name" required />
              <TextField label="Last name" value={form.lastName} onChange={set('lastName')} autoComplete="family-name" required />
            </div>
            <TextField label="Email" type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
            <TextField
              label="Password" type={showPassword ? 'text' : 'password'} value={form.password} onChange={set('password')}
              hint={`At least ${MIN_PASSWORD} characters`} minLength={MIN_PASSWORD} autoComplete="new-password" required
              trailing={
                <button type="button" aria-label={showPassword ? 'Hide characters' : 'Show characters'} onClick={() => setShowPassword(shown => !shown)}
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-app-muted hover:text-app-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue">
                  {showPassword ? <EyeOff aria-hidden className="h-5 w-5" /> : <Eye aria-hidden className="h-5 w-5" />}
                </button>
              }
            />
          </div>
          <div className="space-y-3.5">
            <p className="text-sm text-app-muted">You'll need a passport or ID card before your first transfer.</p>
            <AppButton type="submit" disabled={isLoading}>{isLoading ? 'Creating account…' : 'Create account'}</AppButton>
            <button type="button" onClick={toLogin} className="min-h-11 w-full text-sm font-semibold text-app-blue hover:underline">Already have an account? Sign in</button>
          </div>
        </form>
      </Column>
    </Screen>
  );
};

export default Signup;
