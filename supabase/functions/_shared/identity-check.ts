/**
 * The only file that knows the ID-check provider (Didit). A licensed partner may
 * need another one: replace openCheck and readResult, and the rest stays.
 */
export type CheckState = 'started' | 'checking' | 'approved' | 'declined' | 'closed';
export type CheckResult = { owner: string; session: string; state: CheckState; at: string };

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const states: Record<string, CheckState> = {
  'Not Started': 'started', 'In Progress': 'started', 'Awaiting User': 'started', Resubmitted: 'started',
  'In Review': 'checking', Approved: 'approved', Declined: 'declined',
  Abandoned: 'closed', Expired: 'closed', 'Kyc Expired': 'closed',
};

/** Opens a check for one person and returns the provider's page for it. Any failure throws. */
export async function openCheck(
  settings: { apiKey: string; workflow: string; returnTo: string },
  owner: string,
  request: typeof fetch = fetch,
): Promise<{ session: string; url: string }> {
  const response = await request('https://verification.didit.me/v3/session/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': settings.apiKey },
    body: JSON.stringify({
      workflow_id: settings.workflow,
      vendor_data: owner,
      callback: settings.returnTo,
      // Didit accepts this only from a test key, so a live key can't open a check by mistake.
      sandbox_scenario: 'approve',
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Provider answered ${response.status}`);
  const { session_id: session, url } = await response.json();
  if (typeof session !== 'string' || !uuid.test(session) || !isCheckPage(url)) throw new Error('Unexpected provider answer');
  return { session, url };
}

function isCheckPage(url: unknown): url is string {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === 'https:' && hostname.endsWith('.didit.me');
}

/** True when the provider signed exactly these bytes with our shared secret. */
export async function isSigned(body: Uint8Array, signature: string | null, secret: string): Promise<boolean> {
  if (!secret || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', key, bytes, body);
}

/**
 * Reads a signed message. Null means that it holds no test result for us.
 * An old message sent again does no harm: the database keeps only newer results.
 */
export function readResult(message: unknown): CheckResult | null {
  if (!message || typeof message !== 'object') return null;
  const { webhook_type, environment, session_id, vendor_data, status, created_at } = message as Record<string, unknown>;
  if (webhook_type !== 'status.updated' || environment !== 'sandbox') return null;
  if (typeof session_id !== 'string' || !uuid.test(session_id) || typeof vendor_data !== 'string' || !uuid.test(vendor_data)) return null;
  if (typeof status !== 'string' || !Object.hasOwn(states, status)) return null;
  const at = new Date(typeof created_at === 'number' ? created_at * 1000 : typeof created_at === 'string' ? created_at : NaN);
  if (Number.isNaN(at.getTime())) return null;
  return { owner: vendor_data, session: session_id, state: states[status], at: at.toISOString() };
}
