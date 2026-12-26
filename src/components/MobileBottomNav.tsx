import { Clock, Home, Send, User } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

const tabs = [
  { icon: Home, path: '/dashboard', label: 'Home', also: ['/receive-money', '/add-funds'] },
  { icon: Send, path: '/send-money', label: 'Send', also: [] },
  { icon: Clock, path: '/history', label: 'History', also: [] },
  { icon: User, path: '/profile', label: 'Profile', also: ['/settings', '/help', '/contacts', '/kyc', '/setup-2fa'] },
];

/** The app's menu: a bar at the bottom on phones, a pill beside the logo on computers. */
export function MobileBottomNav() {
  const { pathname } = useLocation();
  const under = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  return (
    <nav aria-label="Main" className="ax-nav">
      <div>
        {tabs.map(({ icon: Icon, path, label, also }) => (
          <Link key={path} to={path} aria-current={under(path) || also.some(under) ? 'page' : undefined}>
            <Icon aria-hidden className="h-[22px] w-[22px]" strokeWidth={2.2} />{label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
