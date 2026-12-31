import type { CapacitorConfig } from '@capacitor/cli';

// The iPhone and Android apps. They ship the web build from `dist` and never load a remote site.
// Built by `npm run build:app`; see docs/MOBILE.md.
const config: CapacitorConfig = {
  // Permanent once published to a store. Change it before then or not at all.
  appId: 'com.alprax.app',
  appName: 'Alprax',
  webDir: 'dist',
  // Shown for a moment behind the page, in the colours of its loading screen.
  backgroundColor: '#fffaf2',
  // The payment server knows the apps by these addresses (ALPRAX_ALLOWED_ORIGINS):
  // https://localhost on Android and capacitor://localhost on iPhone.
  server: { hostname: 'localhost', androidScheme: 'https', iosScheme: 'capacitor' },
  // The page keeps clear of the notch and the home bar itself, with env(safe-area-inset-*).
  ios: { contentInset: 'never' },
  plugins: {
    // The app hides it once its first screen is drawn (src/lib/native/start.ts). If the app can't start,
    // it goes away by itself, so that the error can be seen.
    // Also shown while the app is open, like in a browser.
    PushNotifications: { presentationOptions: ['banner', 'list', 'sound'] },
    SplashScreen: { launchAutoHide: true, launchShowDuration: 8000 },
  },
};

export default config;
