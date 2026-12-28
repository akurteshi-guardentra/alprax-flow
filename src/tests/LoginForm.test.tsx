
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LoginForm } from '@/components/auth/LoginForm';
import { vi, describe, it, expect } from 'vitest';
import { BrowserRouter } from 'react-router-dom';

// Mock useNavigate
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
  };
});

describe('LoginForm', () => {
  // Define the common props
  const defaultProps = {
    email: '',
    setEmail: vi.fn(),
    password: '',
    setPassword: vi.fn(),
    isLoading: false,
    onSubmit: vi.fn(),
    onForgotPassword: vi.fn(),
  };

  it('renders the login form correctly', () => {
    render(
      <BrowserRouter>
        <LoginForm {...defaultProps} />
      </BrowserRouter>
    );

    // Check for important elements
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByText('Sign in')).toBeInTheDocument();
    expect(screen.getByText('Forgot your password?')).toBeInTheDocument();
    expect(screen.queryByText('Fingerprint')).not.toBeInTheDocument();
    expect(screen.queryByText('Number')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeInTheDocument();
  });

  it('calls onSubmit when form is submitted', async () => {
    const mockSubmit = vi.fn(e => e.preventDefault());

    render(
      <BrowserRouter>
        <LoginForm {...defaultProps} email="test@example.com" password="password123" onSubmit={mockSubmit} />
      </BrowserRouter>
    );

    // Submit form
    fireEvent.click(screen.getByText('Sign in'));

    await waitFor(() => {
      expect(mockSubmit).toHaveBeenCalledTimes(1);
    });
  });

  it('calls onForgotPassword when forgot password link is clicked', async () => {
    const mockForgotPassword = vi.fn();

    render(
      <BrowserRouter>
        <LoginForm {...defaultProps} onForgotPassword={mockForgotPassword} />
      </BrowserRouter>
    );

    // Click forgot password link
    fireEvent.click(screen.getByText('Forgot your password?'));

    await waitFor(() => {
      expect(mockForgotPassword).toHaveBeenCalledTimes(1);
    });
  });

  it('shows loading state when isLoading is true', () => {
    render(
      <BrowserRouter>
        <LoginForm {...defaultProps} isLoading={true} />
      </BrowserRouter>
    );

    expect(screen.getByText('Signing in…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /signing in/i })).toBeDisabled();
  });

  it('toggles password visibility when eye icon is clicked', () => {
    render(
      <BrowserRouter>
        <LoginForm {...defaultProps} />
      </BrowserRouter>
    );

    // Initially password field should be of type "password"
    const passwordField = screen.getByLabelText('Password');
    expect(passwordField).toHaveAttribute('type', 'password');

    // Click the eye icon to show password
    const eyeIcon = passwordField.parentElement?.querySelector('button');
    fireEvent.click(eyeIcon as HTMLElement);

    // Now password field should be of type "text"
    expect(passwordField).toHaveAttribute('type', 'text');

    // Click again to hide password
    fireEvent.click(eyeIcon as HTMLElement);

    // Password field should be of type "password" again
    expect(passwordField).toHaveAttribute('type', 'password');
  });
});
