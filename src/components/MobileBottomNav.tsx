import { Clock, Home, Send, User } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';

const tabs = [
  { icon: Home, path: '/dashboard', label: 'Home' },
  { icon: Send, path: '/send-money', label: 'Send' },
  { icon: Clock, path: '/history', label: 'History' },
  { icon: User, path: '/profile', label: 'Profile' },
];

export function MobileBottomNav() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-50 border-t border-app-line bg-white pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-[430px] px-2 pb-2 pt-1">
        {tabs.map(({ icon: Icon, path, label }) => (
          <Link key={path} to={path} aria-current={pathname === path ? 'page' : undefined}
            className={cn('flex h-14 flex-1 flex-col items-center justify-center gap-1 rounded-xl text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue',
              pathname === path ? 'text-app-blue' : 'text-app-muted hover:text-app-ink')}>
            <Icon aria-hidden className="h-6 w-6" />{label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
