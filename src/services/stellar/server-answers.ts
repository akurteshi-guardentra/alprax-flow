/** One request to the payment server, from a person whose sign-in was checked. */
export type Call = { owner: string; token: string; signal: AbortSignal; body: Record<string, string> };

export const refused = (reason: string) => ({ status: 'refused', reason });

/** The database refuses a payment with this code and gives the reason as detail. */
export function refusalReason(error: unknown): string | null {
  const { code, details, detail } = (error ?? {}) as { code?: string; details?: string; detail?: string };
  return code === 'AX001' ? details ?? detail ?? 'refused' : null;
}
