import type { CapacitorConfig } from '@capacitor/cli';

// The app ships the web build from `dist`; it never loads a remote site.
const config: CapacitorConfig = {
  // Permanent once published to a store. Change it before then or not at all.
  appId: 'com.alprax.app',
  appName: 'Alprax',
  webDir: 'dist',
  ios: {
    contentInset: 'always'
  },
  android: {
    captureInput: true
  }
};

export default config;
