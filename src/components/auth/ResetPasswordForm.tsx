import { useState, useRef, useLayoutEffect } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { Actions, AppButton, PasswordField } from '@/components/app/ui';
import { MIN_PASSWORD } from '@/lib/auth/password';
import { t, type Text } from '@/lib/language';
import { toast } from "sonner";

interface Strength { score: number; message: Text }

export const ResetPasswordForm = ({ onSubmitPassword }: { onSubmitPassword?: (password: string) => Promise<boolean | 'refused'> }) => {
  const mounted = useRef(false);
  const submitting = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [passwordStrength, setPasswordStrength] = useState<Strength>({
    score: 0,
    message: 'Password is too weak',
  });

  // Password strength checker function
  const checkPasswordStrength = (password: string): Strength => {
    if (password.length === 0) {
      return {
        score: 0,
        message: 'Password is required',
      };
    }

    let score = 0;
    if (password.length >= 8) score += 1;
    if (/[A-Z]/.test(password)) score += 1;
    if (/[a-z]/.test(password)) score += 1;
    if (/\d/.test(password)) score += 1;
    if (/[^A-Za-z0-9]/.test(password)) score += 1;

    let message: Text;

    switch (score) {
      case 0:
      case 1:
        message = "Password is too weak";
        break;
      case 2:
        message = "Password is weak";
        break;
      case 3:
        message = "Password is good";
        break;
      case 4:
      case 5:
        message = "Password is strong";
        break;
      default:
        message = "Password is too weak";
    }

    return { score, message };
  };

  const handlePasswordChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newPassword = e.target.value;
    setPassword(newPassword);
    setPasswordStrength(checkPasswordStrength(newPassword));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mounted.current || submitting.current) return;

    if (password !== confirmPassword) {
      toast.error(t("Passwords don't match"));
      return;
    }

    if (passwordStrength.score < 3) {
      toast.error(t('Please use a stronger password'));
      return;
    }

    // The server refuses it too, but by then the link would be used up.
    if (password.length < MIN_PASSWORD) {
      toast.error(t('Choose a password with at least {count} characters', { count: MIN_PASSWORD }));
      return;
    }

    submitting.current = true;
    setIsLoading(true);
    try {
      const success = await onSubmitPassword?.(password) ?? false;
      if (!mounted.current) return;
      if (success === 'refused') {
        toast.error(t('Choose a different password. This one is too easy to guess, or you already use it.'));
      } else if (success) {
        setPassword(''); setConfirmPassword(''); setIsSuccess(true);
      } else {
        toast.error(t('Unable to reset your password. Open a fresh reset link and try again.'));
      }
    } catch {
      if (mounted.current) toast.error(t('Unable to reset your password. Open a fresh reset link and try again.'));
    } finally {
      submitting.current = false;
      if (mounted.current) setIsLoading(false);
    }
  };
  if (isSuccess) {
    return (
      <div role="status">
        <h2>{t('Password reset successful!')}</h2>
        <p className="mt-1">{t('Your password has been changed. You can return to the sign-in page when ready.')}</p>
      </div>
    );
  }
  const same = password === confirmPassword, long = password.length >= MIN_PASSWORD;
  return (
    <form onSubmit={handleSubmit}>
      <p className="ax-rest mb-4 text-app-muted">{t('Enter your new password below')}</p>
      <div className="ax-fields">
        <div>
          <PasswordField label={t('New Password')} value={password} onChange={handlePasswordChange} hint={long ? undefined : t('At least {count} characters', { count: MIN_PASSWORD })} autoComplete="new-password" required />
          {long && (
            <div className="mt-2">
              <div aria-hidden className="flex h-1.5 gap-1.5">
                {[1, 2, 3, 4].map(part => <div key={part} className={`flex-1 rounded-full ${part <= passwordStrength.score ? (passwordStrength.score < 3 ? 'bg-app-accent' : 'bg-app-success') : 'bg-app-line'}`} />)}
              </div>
              <p className="ax-roomy mt-1.5 text-sm text-app-muted">{t(passwordStrength.message)}</p>
            </div>
          )}
        </div>
        <div>
          <PasswordField label={t('Confirm Password')} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} autoComplete="new-password" required />
          {confirmPassword && (
            <div className={`${same ? 'ax-roomy ' : ''}mt-2 flex items-center gap-1.5 text-sm font-semibold ${same ? 'text-app-success' : 'text-app-link'}`}>
              {same ? <Check aria-hidden className="h-4 w-4" /> : <AlertTriangle aria-hidden className="h-4 w-4" />}
              <p>{same ? t('Passwords match') : t("Passwords don't match")}</p>
            </div>
          )}
        </div>
      </div>
      <Actions><AppButton type="submit" disabled={isLoading || !onSubmitPassword}>{isLoading ? t('Resetting...') : t('Reset password')}</AppButton></Actions>
    </form>
  );
};
