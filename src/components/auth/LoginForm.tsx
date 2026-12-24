import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppButton, PasswordField, TextField } from '@/components/app/ui';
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
    <form onSubmit={onSubmit} className="flex flex-1 flex-col justify-between gap-8">
      <div className="space-y-5">
        <TextField label="Email" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required />
        <PasswordField label="Password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required />
        <button type="button" onClick={onForgotPassword} className="min-h-11 rounded-lg text-sm font-semibold text-app-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue">
          Forgot your password?
        </button>
      </div>
      <div className="space-y-3">
        <AppButton type="submit" disabled={isLoading}>{isLoading ? 'Signing in…' : 'Sign in'}</AppButton>
        <AppButton tone="secondary" onClick={() => {
          const next = getNextParam();
          navigate(next ? withNext('/signup', next) : '/signup');
        }}>Create account</AppButton>
      </div>
    </form>
  );
};
