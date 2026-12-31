# AI assistants

A person can let Claude or ChatGPT read their own Alprax account. It can read and nothing else.
Only the dev site has this. Prod gets the closed database part and no server.

## Why assistants have keys of their own

Supabase has an OAuth server, and an earlier version of this used it. Its tokens are full sign-ins:
with one, an assistant could write to every table the person can and call our other functions,
such as `wallet-encryption-key` and `stellar-payments`, because `auth.getUser(token)` accepts them.
**Never turn that server on** without first closing all of these.

So an assistant gets a key that only four database functions know (`assistant_swap_code`,
`assistant_renew`, `assistant_check`, `assistant_read`). Only the backend can call them, and none
can pay or change anything. The database keeps fingerprints of keys, not the keys.

## How it works

1. The person pastes `https://<project>.supabase.co/functions/v1/mcp` into their assistant.
2. The assistant learns where to ask from `<site>/.well-known/oauth-authorization-server`, a file
   that `vite.config.ts` writes when `VITE_ASSISTANTS_SITE` is set.
3. `/oauth/consent` asks the person, who has to be signed in, with their code if they use one.
4. The assistant gets a key for one hour and one to renew it, which lasts 30 days and changes each time.

It can ask four things (`supabase/functions/mcp/tools.ts`): name, username and country; the balance;
payments and bills; saved people. Never emails, phone numbers, account numbers or keys.

A connection ends when the person disconnects it under Profile > AI assistants, signs out
everywhere, sets a new password, or connects the same assistant again.

- Codes go only to the addresses in `supabase/functions/_shared/assistants.ts` and
  `assistants.whose`. A new assistant has to be added to both.
- Emergency stop: `update assistants.settings set open = false;`. `true` opens it again, and people stay connected.
- At most 60 questions a minute for each connection.
- Names come from other people. Tools say that they are data, but an assistant that also has other
  tools could still be misled by a name. Never add a tool here that acts.

## Checks

`src/tests/assistantServer.test.ts` joins the real server and database part with the official MCP client,
and tries to misuse them. `e2e-account/assistant.spec.ts` does it with a real browser and account.

The Contacts page also offers `read_visible_contacts` to an assistant built into the browser. It
shows only the contacts on the screen and has nothing to do with the server.
