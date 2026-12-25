import type { ReactNode } from 'react';
import { Screen } from '@/components/app/ui';

/** The screen around the password reset steps. */
export const LoginContainer = ({ children, title, onBack }: { children: ReactNode; title: string; onBack: () => void }) => (
  <Screen title={title} onBack={onBack}>{children}</Screen>
);
