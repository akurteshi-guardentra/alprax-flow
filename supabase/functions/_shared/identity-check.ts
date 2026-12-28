/**
 * The only file that knows the ID-check provider (Didit). A licensed partner may
 * need another one: replace what is in here, and the rest stays.
 */
export type CheckState = 'started' | 'checking' | 'approved' | 'declined' | 'closed';
export type CheckPart = 'id' | 'face' | 'phone' | 'address';
export type CheckAnswer = { state: CheckState; problems: CheckPart[] };
export type CheckNews = { owner: string; session: string };

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const states: Record<string, CheckState> = {
  // Lower case, because Didit's own guides spell "Kyc Expired" in two ways.
  'not started': 'started', 'in progress': 'started', 'awaiting user': 'started', resubmitted: 'started',
  'in review': 'checking', approved: 'approved', declined: 'declined',
  abandoned: 'closed', expired: 'closed', 'kyc expired': 'closed',
};

// Where Didit reports each thing that a full check must cover. A null part is never told to the person:
// they must not learn here that they matched a sanctions or political-exposure list.
const required: Record<string, CheckPart | null> = {
  id_verifications: 'id', liveness_checks: 'face', face_matches: 'face',
  phone_verifications: 'phone', poa_verifications: 'address', aml_screenings: null,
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

/** Reads whose test check a signed message is about. Null means that it isn't for us, or is over 5 minutes old. */
export function readNews(message: unknown, now = Date.now()): CheckNews | null {
  if (!message || typeof message !== 'object') return null;
  // This timestamp is inside the signed text. The one in the headers isn't, so it proves nothing.
  const { webhook_type, environment, session_id, vendor_data, timestamp } = message as Record<string, unknown>;
  if (webhook_type !== 'status.updated' || environment !== 'sandbox') return null;
  if (typeof timestamp !== 'number' || !(Math.abs(now / 1000 - timestamp) <= 300)) return null;
  if (typeof session_id !== 'string' || !uuid.test(session_id) || typeof vendor_data !== 'string' || !uuid.test(vendor_data)) return null;
  return { owner: vendor_data, session: session_id };
}

/**
 * Asks the provider how a check stands now. Messages can arrive twice or in the
 * wrong order, and nothing in them says which is newest, so their own status isn't used.
 * Null means that there is no such check. Any failure throws. Personal details in the answer are dropped.
 */
export async function askAnswer(apiKey: string, news: CheckNews, request: typeof fetch = fetch): Promise<CheckAnswer | null> {
  const response = await request(`https://verification.didit.me/v3/session/${news.session}/decision/`, {
    headers: { 'x-api-key': apiKey },
    signal: AbortSignal.timeout(4_000), // The provider waits 5 seconds for us.
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Provider answered ${response.status}`);
  const answer = await response.json();
  const { session_id, vendor_data, status } = answer;
  if (session_id !== news.session || vendor_data !== news.owner) throw new Error('Unexpected provider answer');
  const known = typeof status === 'string' ? status.toLowerCase() : '';
  if (!Object.hasOwn(states, known)) throw new Error('Unknown provider status');
  const state = states[known];
  const statuses = (name: string): unknown[] => Array.isArray(answer[name]) ? answer[name].map((item: { status?: unknown } | null) => item?.status) : [];
  // An approval counts only if every check really ran. Otherwise a wrong workflow could let people skip
  // their address or the sanctions lists. A reviewer may approve despite a failed part, so that is fine.
  const skipped = Object.keys(required).filter(name => !statuses(name).some(value => typeof value === 'string' && value !== 'Not Finished'));
  if (state === 'approved' && skipped.length) {
    console.error('identity-check: approved without', skipped.join(', '));
    return { state: 'checking', problems: [] };
  }
  const failed = Object.entries(required).flatMap(([name, part]) => part && statuses(name).includes('Declined') ? [part] : []);
  return { state, problems: state === 'declined' ? [...new Set(failed)] : [] };
}
