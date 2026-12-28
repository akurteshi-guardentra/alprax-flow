
import { takeNetworkAttempts } from './offline-network';
import { beforeAll, afterAll, afterEach, vi, expect } from 'vitest';
import { cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Mock browser APIs that may not be available in the test environment
// A plain class: suites that reset every mock must not break it.
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Node-only generator suites have no browser window; retain the offline guard in both environments.
if (typeof window !== 'undefined') window.scrollTo = () => {};
if (typeof window !== 'undefined') Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }))
});

// Handle Intl API mocking - use conditional check for TypeScript
if (typeof Intl !== 'undefined') {
  // Only mock if the property doesn't exist
  if (!('supportedValuesOf' in Intl)) {
    // Use type assertion to avoid TypeScript errors
    Object.defineProperty(Intl, 'supportedValuesOf', {
      value: () => ["UTC"],
      configurable: true
    });
  }
}

// Setup global before and after hooks
beforeAll(() => {
  // Initialize any global test setup here
  console.log('Test suite started');
});

afterEach(() => {
  // Clean up after each test
  cleanup();
  vi.clearAllMocks();
  expect(takeNetworkAttempts(), 'Unexpected network calls, even if application code caught the error').toEqual([]);
});

afterAll(() => {
  // Global test teardown
  console.log('Test suite completed');
});
