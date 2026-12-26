import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, PasswordField, TextField, TextLink } from '@/components/app/ui';
import { getNextParam, withNext } from '@/lib/next-redirect';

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
        <TextField label="Email" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required />
        <PasswordField label="Password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required />
      </div>
      <TextLink className="mt-1 self-start" onClick={onForgotPassword}>Forgot your password?</TextLink>
      <Actions>
        <AppButton type="submit" disabled={isLoading}>{isLoading ? 'Signing in…' : 'Sign in'}</AppButton>
        <AppButton tone="secondary" onClick={() => {
          const next = getNextParam();
          navigate(next ? withNext('/signup', next) : '/signup');
        }}>Create account</AppButton>
      </Actions>
    </form>
  );
};
