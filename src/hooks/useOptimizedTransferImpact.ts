import { useTransferImpact } from './useTransferImpact';

/** Compatibility entry point; unavailable metrics need no polling or observer. */
export function useOptimizedTransferImpact() {
  return { ...useTransferImpact(), isVisible: true };
}
