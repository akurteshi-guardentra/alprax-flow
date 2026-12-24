/** No verified comparison model or measured impact source is implemented yet. */
export function useTransferImpact() {
  return {
    status: 'unavailable' as const,
    message: 'Fee, time and carbon savings are unavailable until verified measurements are available.',
    stats: null,
    isLoading: false,
    impactMetrics: [],
  };
}
