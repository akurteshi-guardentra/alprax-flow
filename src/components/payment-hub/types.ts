import type { UserRecipient } from '@/services/recipient/AbstractRecipientService';

/** Draft UI data only; these annotations do not validate or authorize payments. */
export type PaymentHubRecipient = Pick<UserRecipient, 'id' | 'name' | 'country'> &
  Partial<Pick<UserRecipient, 'identifier' | 'identifierType'>> & {
    stellar_address?: string;
    relationship?: string;
  };

export interface PaymentHubDraft extends Record<string, unknown> {
  action?: string;
  amount?: string;
  description?: string;
  recipient?: PaymentHubRecipient;
  paymentMethod?: string;
  status?: string;
  confirmationId?: string;
  timestamp?: string;
  transactionId?: string;
}
