import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react-swc';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  test: { environment: 'jsdom', setupFiles: ['./src/tests/setup.ts'], include: ['src/tests/stellarReceiveBoundary.test.tsx', 'src/tests/stellarWalletBoundary.test.tsx', 'src/tests/stellarRecoveryStatus.test.tsx', 'src/tests/stellarPaymentReview.test.tsx'] },
});
