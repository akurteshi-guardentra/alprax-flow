import '@/lib/older-browsers'
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { loadFirstPage } from './app-pages';
import './index.css';
import { MobileOptimizations } from '@/components/mobile/MobileOptimizations'
import { appBasePath } from '@/lib/app-base'
import { preferredLanguage, showLanguage } from '@/lib/language'
import { watchKeyboard } from '@/lib/keyboard'
import { startNativeApp } from '@/lib/native/start'
import { logger } from '@/utils/logger'
import { monitor } from '@/utils/monitoring'
import { NetworkResilience } from '@/utils/network-resilience'

monitor.initialize()
NetworkResilience.initialize()
watchKeyboard()
// The error tracker starts itself when App imports it.
// Earlier versions kept these on the phone, also after signing out.
try {
  Object.keys(localStorage).filter(key => /^(user_actions|performance_metrics|app_error_reports|error_error_.+)$/.test(key))
    .forEach(key => localStorage.removeItem(key))
} catch { /* No storage here. */ }

// Error boundary for uncaught errors
window.addEventListener('error', (event) => {
  logger.error('Uncaught error', {
    metadata: {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      error: event.error
    }
  })
})

window.addEventListener('unhandledrejection', (event) => {
  logger.error('Unhandled promise rejection', {
    metadata: {
      reason: event.reason
    }
  })
})

/** Only a hint for which file to load first. Whether someone is signed in is decided by AuthContext. */
function hasSession() {
  try { return Object.keys(localStorage).some(key => /^sb-.+-auth-token$/.test(key)) } catch { return false }
}
loadFirstPage(window.location.pathname.slice(appBasePath().length - 1), hasSession())

const container = document.getElementById("root");
if (!container) {
  throw new Error("Root element not found");
}

const app = (
  <MobileOptimizations>
    <App />
  </MobileOptimizations>
);
// Use StrictMode only in development for better debugging
const start = () => {
  createRoot(container).render(import.meta.env.DEV ? <React.StrictMode>{app}</React.StrictMode> : app);
  startNativeApp().catch(() => logger.error('The phone parts did not start'));
};

const language = preferredLanguage();
if (language === 'en') start();
else {
  // The words come first, so nothing flashes in English. On a very slow line the app starts without them.
  const ready = showLanguage(language).catch(() => logger.warn('Language file unavailable'));
  void Promise.race([ready, new Promise(done => setTimeout(done, 4000))]).then(start);
}
