import { supabase } from '@/integrations/supabase/client';
import { isBillKind } from '@/lib/bills';

export interface BillCountry { code: string; /** The person lives there. */ home: boolean; shown: boolean; /** Worth asking whether they have family there. */ ask: boolean }
export interface BillCompany { id: string; country: string; kind: string }
export interface SavedBill { id: string; company: string; code: string; name: string; /** Paid this month. */ done: boolean }
export interface BillPayment {
  id: string; company: string; kind: string; country: string; code: string; name: string | null; holder: string; period: string; cents: number;
  /** paid: we have the money, the company hasn't confirmed. refused: the money is on its way back. */
  state: 'paying' | 'paid' | 'confirmed' | 'refused' | 'returned';
  at: string; hash: string; receipt: string | null; refund_hash: string | null;
}
export interface Bills { countries: BillCountry[]; companies: BillCompany[]; saved: SavedBill[]; payments: BillPayment[] }

/** Everything about bills for the signed-in person. Throws when it isn't known. */
export async function readBills(signal?: AbortSignal): Promise<Bills> {
  const request = supabase.rpc('my_bills');
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  const { countries, companies, saved, payments } = (data ?? {}) as unknown as Partial<Bills>;
  if (error || !Array.isArray(countries) || !Array.isArray(companies) || !Array.isArray(saved) || !Array.isArray(payments)) throw new Error('Bills unavailable');
  // A kind this version of the app doesn't know can't be shown.
  const known = companies.filter(company => isBillKind(company.kind));
  return { countries, companies: known, saved: saved.filter(bill => known.some(company => company.id === bill.company)), payments: payments.filter(payment => isBillKind(payment.kind)) };
}
