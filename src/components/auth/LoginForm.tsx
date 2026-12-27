import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, PasswordField, TextField, TextLink } from '@/components/app/ui';
import { getNextParam, withNext } from '@/lib/next-redirect';
import { t } from '@/lib/language';

interface LoginFormProps {
  email: string;
  setEmail: (email: string) => void;
  password: string;
  setPassword: (password: string) => void;
  isLoading: boolean;
  onSubmit: (e: FormEvent) => Promise<void>;
  onForgotPassword: () => void;
}

export const LoginForm = ({ email, setEmail, password, setPassword, isLoading, onSubmit, onForgotPassword }: LoginFormProps) => {
  const navigate = useNavigate();
  return (
    <form onSubmit={onSubmit}>
      <div className="space-y-4">
        <TextField label={t('Email')} type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required />
        <PasswordField label={t('Password')} value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required />
      </div>
      <TextLink className="mt-1 self-start" onClick={onForgotPassword}>{t('Forgot your password?')}</TextLink>
      <Actions>
        <AppButton type="submit" disabled={isLoading}>{isLoading ? t('Signing in…') : t('Sign in')}</AppButton>
        <AppButton tone="secondary" onClick={() => {
          const next = getNextParam();
          navigate(next ? withNext('/signup', next) : '/signup');
        }}>{t('Create account')}</AppButton>
        <TextLink onClick={() => navigate('/help')}>{t('Get help')}</TextLink>
      </Actions>
    </form>
  );
};
