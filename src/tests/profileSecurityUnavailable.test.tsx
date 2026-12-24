import { StrictMode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => { throw new Error('Profile security must not import the live client'); });
vi.mock('@supabase/supabase-js', () => { throw new Error('SDK forbidden'); });
import { ProfileSecurity } from '@/components/profile/ProfileSecurity';

describe('profile security unavailable boundaries', () => {
  it('collects no passwords and has no password-update action', () => {
    const { container } = render(<ProfileSecurity />);
    expect(container.querySelectorAll('input')).toHaveLength(0);
    expect(screen.getByRole('status')).toHaveTextContent('Password changes from this screen are currently unavailable');
    const button = screen.getByRole('button', { name: 'Password changes unavailable' });
    expect(button).toBeDisabled(); fireEvent.click(button);
    expect(container.querySelector('form')).toBeNull();
  });
  it('does not offer unsupported verification or higher-limit claims', () => {
    render(<ProfileSecurity />);
    expect(screen.getByRole('button', { name: 'Verification unavailable' })).toBeDisabled();
    expect(screen.queryByText(/higher transaction limits/)).toBeNull();
  });
  it('remains inert during StrictMode mount and rerender', () => {
    const view = render(<StrictMode><ProfileSecurity /></StrictMode>);
    view.rerender(<StrictMode><ProfileSecurity /></StrictMode>);
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });
});
