/**
 * Sends a notice to browsers (Web Push), Android (Firebase) and iPhones (Apple).
 * Only what the platform has built in, so it runs and can be tested anywhere.
 */
export type Language = 'en' | 'de' | 'sq';
export interface Device { session: string; channel: 'web' | 'android' | 'iphone'; address: string; key: string | null; secret: string | null; language: Language }
/** gone: the phone has no Alprax any more. again: worth another try. refused: our keys or our message are wrong. */
export type Result = 'sent' | 'gone' | 'again' | 'refused';
export interface Keys { web?: string; contact?: string; android?: string; appleKey?: string; appleKeyId?: string; appleTeamId?: string }
interface Message { id: string; title: string; body: string; url: string }

/** Shown on a locked screen, and Google and Apple can read it: never a name, an amount or a company. */
const texts: Record<string, { url: string } & Record<Language, [title: string, body: string]>> = {
  arrived: { url: 'history', en: ['Money arrived', 'Open Alprax to see who sent it.'], de: ['Geld ist angekommen', 'Öffne Alprax und sieh, von wem.'], sq: ['Mbërritën para', 'Hap Alprax për të parë kush i dërgoi.'] },
  sign_in: { url: 'profile/safety', en: ['New sign-in to your account', "Wasn't you? Open Alprax and sign out everywhere."], de: ['Neue Anmeldung in deinem Konto', 'Warst du das nicht? Öffne Alprax und melde dich überall ab.'], sq: ['Hyrje e re në llogarinë tënde', 'Nuk ishe ti? Hap Alprax dhe dil kudo.'] },
  answer: { url: 'help/write', en: ['We answered your message', 'Open Alprax to read it.'], de: ['Wir haben dir geantwortet', 'Öffne Alprax und lies die Antwort.'], sq: ['Iu përgjigjëm mesazhit tënd', 'Hap Alprax për ta lexuar.'] },
  bill_paid: { url: 'bills', en: ['Your bill is paid', 'Open Alprax to see the receipt.'], de: ['Rechnung bezahlt', 'Öffne Alprax und sieh den Beleg.'], sq: ['Fatura jote u pagua', 'Hap Alprax për të parë dëftesën.'] },
  bill_returned: { url: 'bills', en: ['The money for your bill is back', 'Open Alprax to see what happened.'], de: ['Das Geld für deine Rechnung ist zurück', 'Öffne Alprax und sieh, was passiert ist.'], sq: ['Paratë për faturën tënde u kthyen', 'Hap Alprax për të parë çfarë ndodhi.'] },
};
/** Null for a kind that isn't sent to phones. */
export function messageFor(id: string, kind: string, language: Language): Message | null {
  const text = Object.hasOwn(texts, kind) ? texts[kind] : null;
  if (!text) return null;
  const [title, body] = text[language] ?? text.en;
  return { id, title, body, url: text.url };
}

const HOUR = 3600; // The database gives up after the same time.
const utf8 = (text: string) => new TextEncoder().encode(text);
const joined = (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
};
export const toText = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const toBytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
const now = () => Math.floor(Date.now() / 1000);

async function signed(header: object, claims: object, key: CryptoKey, algorithm: AlgorithmIdentifier | EcdsaParams): Promise<string> {
  const text = `${toText(utf8(JSON.stringify(header)))}.${toText(utf8(JSON.stringify(claims)))}`;
  return `${text}.${toText(new Uint8Array(await crypto.subtle.sign(algorithm, key, utf8(text))))}`;
}
const ES256 = { name: 'ECDSA', hash: 'SHA-256' }, P256 = { name: 'ECDSA', namedCurve: 'P-256' };
const fromPem = (pem: string) => toBytes(pem.replace(/-----[A-Z ]+-----|\\n|\s/g, ''));

// Browsers: RFC 8030, 8188, 8291 and 8292 ------------------------------------

/** Our key is kept as "x.y.d", each in base64url. Browsers get the first two. */
export function webPublicKey(key: string): string {
  const [x, y] = key.split('.');
  return toText(joined(Uint8Array.of(4), toBytes(x), toBytes(y)));
}

async function derive(salt: Uint8Array, from: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** Only the browser that gave us its key and secret can read the result. `fixed` is for the test. */
export async function encryptForBrowser(text: Uint8Array, browserKey: string, browserSecret: string, fixed?: { pair: CryptoKeyPair; salt: Uint8Array }): Promise<Uint8Array> {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = fixed?.pair ?? await crypto.subtle.generateKey(curve, true, ['deriveBits']) as CryptoKeyPair;
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const theirs = toBytes(browserKey), ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, curve, false, []) }, pair.privateKey, 256));
  const secret = await derive(toBytes(browserSecret), shared, joined(utf8('WebPush: info\0'), theirs, ours), 32);
  const key = await crypto.subtle.importKey('raw', await derive(salt, secret, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await derive(salt, secret, utf8('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, joined(text, Uint8Array.of(2))));
  return joined(salt, Uint8Array.of(0, 0, 16, 0, ours.length), ours, sealed);
}

async function toBrowser(device: Device, message: Message, keys: Keys, send: typeof fetch): Promise<Result> {
  if (!keys.web || !keys.contact || !device.key || !device.secret) return 'refused';
  const [x, y, d] = keys.web.split('.');
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y, d }, P256, false, ['sign']);
  const token = await signed({ typ: 'JWT', alg: 'ES256' }, { aud: new URL(device.address).origin, exp: now() + 12 * HOUR, sub: keys.contact }, key, ES256);
  const { status } = await send(device.address, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `vapid t=${token}, k=${webPublicKey(keys.web)}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: String(HOUR), Urgency: 'high', Topic: message.id.replace(/-/g, '') },
    body: await encryptForBrowser(utf8(JSON.stringify(message)), device.key, device.secret),
  });
  return status === 404 || status === 410 ? 'gone' : result(status);
}
const result = (status: number): Result => status >= 200 && status < 300 ? 'sent' : status === 429 || status >= 500 ? 'again' : 'refused';

// Android: Firebase Cloud Messaging, HTTP v1 ----------------------------------

async function firebaseToken(account: { client_email: string; private_key: string }, send: typeof fetch): Promise<string> {
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('pkcs8', fromPem(account.private_key), algorithm, false, ['sign']);
  const assertion = await signed({ typ: 'JWT', alg: 'RS256' }, { iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now(), exp: now() + 600 }, key, algorithm);
  const response = await send('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  const { access_token } = await response.json();
  if (!response.ok || typeof access_token !== 'string') throw new Error('Firebase sign-in refused');
  return access_token;
}

async function toAndroid(device: Device, message: Message, account: { project_id: string }, token: string, send: typeof fetch): Promise<Result> {
  const { status } = await send(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
    method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: device.address, notification: { title: message.title, body: message.body }, data: { url: message.url },
      android: { priority: 'HIGH', ttl: `${HOUR}s`, notification: { channel_id: 'notices', tag: message.id } } } }),
  });
  return status === 404 ? 'gone' : result(status);
}

// iPhone: Apple Push Notification service, with a key from the developer account ---

async function toIphone(device: Device, message: Message, token: string, send: typeof fetch): Promise<Result> {
  const response = await send(`https://api.push.apple.com/3/device/${device.address}`, {
    method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { authorization: `bearer ${token}`, 'apns-topic': 'com.alprax.app', 'apns-push-type': 'alert', 'apns-priority': '10',
      'apns-expiration': String(now() + HOUR), 'apns-collapse-id': message.id },
    body: JSON.stringify({ aps: { alert: { title: message.title, body: message.body }, sound: 'default' }, url: message.url }),
  });
  if (response.status === 410) return 'gone';
  if (response.status === 400 && (await response.json().catch(() => null))?.reason === 'BadDeviceToken') return 'gone';
  return result(response.status);
}

/** Tells each phone, and says what became of it. One that fails never stops the others. */
export async function tell(id: string, kind: string, devices: Device[], keys: Keys, send: typeof fetch = fetch): Promise<Result[]> {
  let firebase: Promise<string> | undefined, apple: Promise<string> | undefined;
  return await Promise.all(devices.map(async (device): Promise<Result> => {
    const message = messageFor(id, kind, device.language);
    if (!message) return 'refused';
    try {
      if (device.channel === 'web') return await toBrowser(device, message, keys, send);
      if (device.channel === 'android') {
        if (!keys.android) return 'refused';
        const account = JSON.parse(keys.android);
        return await toAndroid(device, message, account, await (firebase ??= firebaseToken(account, send)), send);
      }
      const { appleKey, appleKeyId, appleTeamId } = keys;
      if (!appleKey || !appleKeyId || !appleTeamId) return 'refused';
      apple ??= crypto.subtle.importKey('pkcs8', fromPem(appleKey), P256, false, ['sign'])
        .then(key => signed({ alg: 'ES256', kid: appleKeyId }, { iss: appleTeamId, iat: now() }, key, ES256));
      return await toIphone(device, message, await apple, send);
    } catch {
      return 'again';
    }
  }));
}
