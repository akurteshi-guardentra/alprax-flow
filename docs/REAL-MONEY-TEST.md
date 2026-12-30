# Real-money test

The owner's own test of Alprax with about 20 euros of real money: EURC, issued by
Circle, on Stellar's public network, between two Alprax accounts of the same person.
**It is switched off.** Switching it on, buying XLM and funding an account each need
the owner's yes.

It is no way to serve customers. Nobody else may send or receive, there is no fee, and
it must not be advertised. Other people's money needs a licence or a licensed partner.

## What it can and can't do

- Two accounts at most, added by hand. Everyone else is refused.
- 5 euros per payment, 20 euros in 24 hours, 20 euros bought in all. The database
  tables can't hold a higher limit.
- Money goes only to the other account, back to Alprax's own account, or to the one
  exchange address saved in the database. The browser can't choose an address.
- Every payment needs two keys: the person's and Alprax's. Alprax alone can't take the
  money, and the person alone can't get around the limits.
- Buying and changing back stop when the market takes more than 5% for both together.

Someone else could still send EURC to a wallet's address, as on any public ledger. The
wallets' balances and payments are public too.

## Where things are

| | |
| --- | --- |
| The switch | `supabase/real-money-test/switch.json` |
| Database, not a migration on purpose | `supabase/real-money-test/schema.sql` |
| Server and browser code | `src/services/real-money` |
| The page, reachable only while on | `src/pages/RealMoney.tsx`, at `/real-money` |
| What follows the switch | `.github/workflows/real-money-test.yml` |

It shares no key, table or server with the test euros. Its two keys are secrets of the dev
Supabase project, made once by the workflow: `REAL_MONEY_TREASURY_SECRET` pays fees and is
the second signer, and `REAL_MONEY_WALLET_SECRET` locks the wallets' own random keys.
**Never delete or change them while there is money in the test:** nobody could move it again.

## Switching it on

1. After the owner's yes, merge a pull request that sets `state` to `prepared`. The
   workflow makes the keys and shows Alprax's public key. The test stays closed.
2. Add the two accounts, and the exchange address for the money that is left at the end.
   Copy the address, the memo and the memo's type from the exchange's XLM deposit page.

   ```sql
   insert into real_money_test.people (slot, owner) select 1, id from auth.users where email = '<first>';
   insert into real_money_test.people (slot, owner) select 2, id from auth.users where email = '<second>';
   update real_money_test.settings set return_address = 'G…', return_memo_type = 'id', return_memo = '…';
   ```

3. Merge a pull request that sets `state` to `on` and `treasuryKey` to that public key.
4. The owner buys XLM at a licensed exchange in their own name and withdraws it to the
   address that the page shows. About 6 XLM stay locked or pay fees; the rest buys the euros.
   Withdraw a small amount first and check that it arrives.

Only XLM moves between the exchange and Alprax, because many exchanges offer EURC on other
networks but not on Stellar. The page buys and sells the euros on Stellar's own market.

## Using it

On the dev site, under Profile > Real-money test, signed in with each account: set the
account up, buy euros, send them to the other account and back, change them back to
XLM, and send what is left to the exchange.

## Stopping

At once, in Supabase's SQL editor. Payments already accepted still finish:

```sql
update real_money_test.settings set open = false;
```

Or set `state` to `off`, which also removes the page. Nothing is deleted, so the money can
still be moved after switching on again. Change the euros back and send the rest to the
exchange before removing anything.

## Tests

`npx vitest run src/tests/realMoney.test.ts` runs the real browser code, server and database
rules against a made-up ledger. `npm run test:testnet` runs the same on Stellar's free test
network. Neither touches real money, and Stellar's public network was never tried.
