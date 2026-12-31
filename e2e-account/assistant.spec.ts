import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ports } from '../scripts/private-copy.mjs';
import { connectDatabase } from '../supabase/functions/mcp/database';
import { createAssistantHandler } from '../supabase/functions/mcp/handler';
import { newAccount, password } from './support';

// Plays Claude: the real server, database, sign-in and screens, and only Claude's own page is made up.
const supabaseUrl = `http://127.0.0.1:${ports.api}`, site = `http://127.0.0.1:${ports.site}`, CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const serviceKey = readFileSync(new URL('../.private-copy/service-key', import.meta.url), 'utf8');
const handler = createAssistantHandler({ supabaseUrl, site, database: connectDatabase(supabaseUrl, serviceKey), balance: async () => null });

test('an assistant is approved, reads, and is disconnected', async ({ page, browser }) => {
  const email = await newAccount(page);
  const claude = await (await browser.newContext()).newPage(); // Signed out, so signing in comes first.
  await claude.route('https://claude.ai/**', route => route.fulfill({ body: 'Back in Claude' }));

  const directions = await (await claude.request.get(`${site}/.well-known/oauth-authorization-server`)).json();
  const client = await (await handler(new Request(directions.registration_endpoint, { method: 'POST', body: JSON.stringify({ redirect_uris: [CLAUDE] }) }))).json();
  const verifier = randomBytes(32).toString('base64url');
  const start = `${directions.authorization_endpoint}?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: CLAUDE, state: 'x&y',
    scope: 'read', resource: `${supabaseUrl}/functions/v1/mcp`, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') })}`;
  await claude.goto(start);
  await claude.getByLabel('Email').fill(email);
  await claude.getByLabel('Password').fill(password);
  await claude.locator('form button[type=submit]').click();
  await expect(claude.getByRole('heading', { name: 'Let Claude read your Alprax?' })).toBeVisible();
  await expect(claude.getByText(email)).toBeVisible();

  const size = claude.viewportSize()!;
  for (const [width, height] of [[360, 560], [390, 664], [1280, 600]]) {
    await claude.setViewportSize({ width, height });
    await expect(claude.getByRole('button', { name: 'Yes, let it read' })).toBeInViewport({ ratio: 1 });
    await expect(claude.getByRole('button', { name: 'No', exact: true })).toBeInViewport({ ratio: 1 });
  }
  await claude.setViewportSize(size);

  await claude.getByRole('button', { name: 'Yes, let it read' }).click();
  await claude.waitForURL(/^https:\/\/claude\.ai\//);
  const back = new URL(claude.url()).searchParams;
  expect([back.get('state'), back.get('iss')]).toEqual(['x&y', site]);
  const keys = await (await handler(new Request(directions.token_endpoint, { method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', code: back.get('code')!, client_id: client.client_id, redirect_uri: CLAUDE, code_verifier: verifier }) }))).json();
  const ask = (name: string) => handler(new Request(`${supabaseUrl}/functions/v1/mcp`, { method: 'POST',
    headers: { Authorization: `Bearer ${keys.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }) }));
  expect((await (await ask('get_profile')).json()).result.structuredContent).toEqual({ profile: { name: 'Mira Hoxha', country: 'AT', username: null } });
  expect((await (await ask('list_payments')).json()).result.structuredContent.payments).toEqual([]);

  // The key opens nothing else: not the database, and not the person's sign-in.
  for (const path of ['/rest/v1/profiles?select=*', '/auth/v1/user']) {
    const answer = await fetch(supabaseUrl + path, { headers: { apikey: serviceKey, Authorization: `Bearer ${keys.access_token}` } });
    expect([401, 403]).toContain(answer.status);
  }

  await page.goto('/profile');
  await page.getByRole('button', { name: /AI assistants/ }).click();
  await expect(page.getByText(/Last read on/)).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect Claude' }).click();
  await expect(page.getByRole('button', { name: 'Disconnect Claude' })).toBeHidden();
  expect((await ask('get_profile')).status).toBe(401);
});
