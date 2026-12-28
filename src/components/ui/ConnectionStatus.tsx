import { useEffect, useRef, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import '@/components/app/swallow.css';
import { t } from '@/lib/language';

/** Says when there is no internet, for as long as it lasts. */
export function ConnectionStatus() {
  const isOnline = useConnectionStatus();
  const wasOffline = useRef(!isOnline);

  useEffect(() => {
    if (isOnline && wasOffline.current) toast.success(t("You're back online"));
    wasOffline.current = !isOnline;
  }, [isOnline]);

  if (isOnline) return null;
  return <p role="status" className="ax-offline"><WifiOff aria-hidden className="h-5 w-5 flex-none" />{t('No internet. Check your connection.')}</p>;
}

// Network status hook
export function useConnectionStatus() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
