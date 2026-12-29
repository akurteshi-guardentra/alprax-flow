import { DurableObject } from 'cloudflare:workers';
import { decide, look } from './check.mjs';

/** Remembers the last check, so that one outage makes one alert and not one every five minutes. */
export class Memory extends DurableObject {
  async check() {
    const down = await look(this.env);
    const { state, message } = decide(await this.ctx.storage.get('state'), down, Date.now());
    if (message) {
      console.log(message);
      // If the alert can't be sent, the old state stays and the next check tries again.
      if (this.env.ALERT_WEBHOOK) {
        const answer = await fetch(this.env.ALERT_WEBHOOK, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: message }), signal: AbortSignal.timeout(10_000),
        });
        if (!answer.ok) throw new Error(`The alert was refused (${answer.status})`);
      } else console.warn('ALERT_WEBHOOK is not set, so nobody was told');
    }
    await this.ctx.storage.put('state', state);
  }
  async last() {
    const { at = null, failing = [] } = await this.ctx.storage.get('state') ?? {};
    return { checkedAt: at && new Date(at).toISOString(), down: failing, alerts: Boolean(this.env.ALERT_WEBHOOK) };
  }
}
const memory = env => env.MEMORY.get(env.MEMORY.idFromName('prod'));

export default {
  scheduled: (event, env) => memory(env).check(),
  // Read-only: the last result, for the test in prod-smoke.yml.
  fetch: async (request, env) => Response.json(await memory(env).last(), { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } }),
};
