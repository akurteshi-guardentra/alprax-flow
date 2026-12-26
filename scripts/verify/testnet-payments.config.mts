import { defineConfig } from 'vitest/config';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
export default defineConfig({
  root,
  resolve: { alias: { '@': path.join(root, 'src') } },
  test: { environment: 'node', include: ['src/tests/testnetPayments.live.ts'], disableConsoleIntercept: true, bail: 1 },
});
