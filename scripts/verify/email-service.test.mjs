import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '../email-service.mjs';

const project = 'a'.repeat(20);
const service = { smtp_host: 'smtp.example', smtp_port: '465', smtp_admin_email: 'hello@example.com', rate_limit_email_sent: 60 };
const run = async (options, answer = body => ({ ok: true, status: 200, json: async () => ({ ...body, smtp_port: 465 }) })) => {
  const sent = [], lines = [];
  await connect({ project, token: 'the-token', key: 'the-key', service, log: line => lines.push(line),
    send: async (url, { body }) => { sent.push(JSON.parse(body)); return answer(JSON.parse(body)); }, ...options });
  return { sent, lines };
};

test('changes nothing until the key of an email service is saved', async () => {
  const { sent, lines } = await run({ key: '' });
  assert.equal(sent.length, 0);
  assert.match(lines[0], /EMAIL_SERVICE_KEY is not set/);
});
test('sends the settings with the key, and never prints the key', async () => {
  const { sent, lines } = await run();
  assert.deepEqual(sent, [{ ...service, smtp_pass: 'the-key' }]);
  assert.doesNotMatch(lines.join(), /the-key|the-token/);
});
test('stops without a sender address, when refused, and when a setting is not kept', async () => {
  await assert.rejects(run({ service: { ...service, smtp_admin_email: null } }), /smtp_admin_email/);
  await assert.rejects(run({}, () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(run({}, () => ({ ok: true, json: async () => ({ ...service, smtp_host: null, smtp_pass: 'the-key' }) })), error => /Not kept: smtp_host/.test(error.message) && !/the-key/.test(error.message));
});
