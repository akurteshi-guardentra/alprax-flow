import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settings } from '../emails/emails.mjs';
import { apply } from '../emails/apply.mjs';

const project = 'a'.repeat(20);
const texts = Object.entries(settings).filter(([, value]) => typeof value === 'string');
/** A stand-in for Supabase's settings server. */
const server = (config, { refuse, forget } = {}) => {
  const asked = [];
  return { asked, config, send: async (url, { method, body }) => {
    asked.push({ url, method, body: body && JSON.parse(body) });
    if (refuse === method) return { ok: false, status: 403 };
    if (method === 'PATCH' && !forget) Object.assign(config, JSON.parse(body));
    return { ok: true, status: 200, json: async () => ({ ...config }) };
  } };
};

test('every email has the three languages, and prints nothing a stranger could have written', () => {
  assert.equal(texts.length, 20);
  for (const [name, text] of texts) {
    assert.equal(text.match(/if eq \$l "(sq|de)"/g).length, 2, name);
    if (name.includes('templates')) assert.deepEqual([...text.matchAll(/<div lang="(\w+)">/g)].map(match => match[1]), ['sq', 'de', 'en'], name);
    const printed = [...text.matchAll(/\{\{\s*(\.[\w.]+)\s*\}\}/g)].map(match => match[1]);
    assert.ok(printed.every(value => ['.ConfirmationURL', '.Token'].includes(value)), name);
    assert.doesNotMatch(text, /undefined|\[object/, name);
  }
});
test('changes only the emails that differ, and nothing the second time', async () => {
  const it = server({ ...settings, mailer_subjects_recovery: 'Old', site_url: 'https://keep.example' }), lines = [];
  await apply({ project, token: 't', send: it.send, log: line => lines.push(line) });
  assert.deepEqual(it.asked.find(call => call.method === 'PATCH').body, { mailer_subjects_recovery: settings.mailer_subjects_recovery });
  assert.equal(it.config.site_url, 'https://keep.example');
  assert.ok(lines.some(line => line.includes('"Old"')) && !lines.join().includes('keep.example'));
  it.asked.length = 0;
  await apply({ project, token: 't', send: it.send, log: () => {} });
  assert.deepEqual(it.asked.map(call => call.method), ['GET']);
});
test('says so when it is refused or not kept', async () => {
  const run = options => apply({ project, token: 'secret-token', send: server({}, options).send, log: () => {} });
  await assert.rejects(run({ refuse: 'GET' }), /may not read/);
  await assert.rejects(run({ refuse: 'PATCH' }), /may not change/);
  await assert.rejects(run({ forget: true }), /Not kept/);
  await assert.rejects(apply({ project: '', token: 't' }), /are needed/);
});
