import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react-swc';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'dist/',
        'build/',
        '.git/',
        '**/*.d.ts',
        '**/index.ts',
        'src/vite-env.d.ts',
        'src/integrations/supabase/types.ts',
        'tailwind.config.ts',
        'vite.config.ts',
        'capacitor.config.ts'
      ],
      thresholds: {
        global: {
          branches: 80,
          functions: 80,
          lines: 80,
          statements: 80
        }
      }
    },
    // Reviewed, mocked/pure suites only. Legacy tests can call live Supabase.
    // Expand this list only after checking imports and external side effects.
    include: [
      'src/tests/mcpAccess.test.ts',
      'src/tests/oauthReturnPath.test.ts',
      'src/tests/offlineNetwork.test.ts',
      'src/tests/transactionRendering.test.tsx',
      'src/tests/storageInfo.test.ts',
      'src/tests/browserCapabilities.test.ts',
      'src/tests/performanceMonitor.test.ts',
      'src/tests/storageValidation.test.ts',
      'src/tests/transactionCache.test.ts',
      'src/tests/oauthConsent.test.tsx',
      'src/tests/stripeOutcome.test.tsx',
      'src/tests/paymentRepositoryAdapter.test.ts',
      'src/tests/stripeRecoveryAdapter.test.ts',
      'src/tests/customerProvisioning.test.ts',
      'src/tests/paymentIdentityAdapter.test.ts',
      'src/tests/paymentRecoveryHandler.test.ts',
      'src/tests/paymentRecovery.test.ts',
      'src/tests/paymentIdentity.test.tsx',
      'src/tests/realtimePaymentStatus.test.tsx',
      'src/tests/fundingHistoryIsolation.test.tsx',
      'src/tests/requestOptimization.test.ts',
      'src/tests/performanceCallbackLifecycle.test.tsx',
      'src/tests/authContextLifecycle.test.tsx',
      'src/tests/transactionAccountIsolation.test.tsx',
      'src/tests/bundleOptimizerBoundary.test.ts',
      'src/tests/optimizedCallbacks.test.tsx',
      'src/tests/stellarAccountIsolation.test.tsx',
      'src/tests/userAccountIsolation.test.tsx',
      'src/tests/currencyRateBoundary.test.ts',
      'src/tests/authGuardIsolation.test.tsx',
      'src/tests/transferTemplateIsolation.test.tsx',
      'src/tests/legacySendContainment.test.ts',
      'src/tests/favoriteRecipientIsolation.test.tsx',
      'src/tests/paymentTemplateCreation.test.tsx',
      'src/tests/pwaLifecycle.test.tsx',
      'src/tests/optimizedRenderHooks.test.tsx',
      'src/tests/biometricStateBoundary.test.tsx',
      'src/tests/deploymentHealthBoundary.test.ts',
      'src/tests/transferImpactBoundary.test.tsx',
      'src/tests/securityClaimsBoundary.test.tsx',
      'src/tests/legacySendUnavailableUI.test.tsx',
      'src/tests/deviceInfoLifecycle.test.tsx',
      'src/tests/TransactionHistory.test.tsx',
      'src/tests/passwordRecoverySession.test.tsx',
      'src/tests/onboardingOwnerBoundary.test.tsx',
      'src/tests/encryptionOwnerBoundary.test.ts',
      'src/tests/transactionHistoryIsolation.test.tsx',
      'src/tests/ResetPasswordForm.test.tsx',
      'src/tests/accountCreationOwnerBoundary.test.ts',
      'src/tests/onboardingCreationOwner.test.tsx',
      'src/tests/deviceOrientationLifecycle.test.tsx',
      'src/tests/kycUnavailable.test.tsx',
      'src/tests/AbstractAccountService.test.ts',
      'src/tests/fundingSelectorUnavailable.test.tsx',
      'src/tests/appBase.test.ts',
      'src/tests/appBaseAuthUrls.test.tsx',
      'src/tests/numberAuthUnavailable.test.tsx',
      'src/tests/setup2FAUnavailable.test.tsx',
      'src/tests/fundingStep.test.tsx',
      'src/tests/fundingSettlement.test.ts',
      'src/tests/legacyPayment.test.ts',
      'src/tests/fundingAmount.test.ts',
      'src/tests/schedulerAuth.test.ts',
      'src/tests/errorMessage.test.ts',
      'src/tests/performanceInfo.test.tsx',
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build}.config.*'
    ]
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
