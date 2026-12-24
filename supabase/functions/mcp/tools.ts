import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const readOnly = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

function reply(key: string, data: unknown, error: { message: string } | null) {
  if (error) return { content: [{ type: 'text' as const, text: error.message }], isError: true };
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: { [key]: data },
  };
}

/** Read-only tools. `supabase` must carry the caller's own token so row-level security applies. */
export function registerTools(server: McpServer, supabase: SupabaseClient, userId: string) {
  server.registerTool('get_profile', {
    title: 'Get profile',
    description: "Return the signed-in user's Alprax profile (account id, display name, KYC level, country).",
    annotations: readOnly,
  }, async () => {
    const { data, error } = await supabase
      .from('profiles')
      .select('user_account_id, full_name, country, kyc_level, preferred_currency')
      .eq('id', userId)
      .maybeSingle();
    return reply('profile', data ?? null, error);
  });

  server.registerTool('list_contacts', {
    title: 'List contacts',
    description: "List the signed-in user's saved payment contacts with their names, country and preferred currency.",
    annotations: readOnly,
  }, async () => {
    const { data, error } = await supabase
      .from('favorite_recipients')
      .select('id, recipient_name, country, currency, relationship, last_sent_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100);
    return reply('contacts', data ?? [], error);
  });

  server.registerTool('list_transactions', {
    title: 'List transactions',
    description: "List the signed-in user's recent payments in fiat currency with confirmation IDs, newest first.",
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(20)
        .describe('Maximum number of transactions to return (1-100).'),
    },
    annotations: readOnly,
  }, async ({ limit }: { limit: number }) => {
    const { data, error } = await supabase
      .from('stellar_transactions')
      .select('id, confirmation_id, fiat_amount, fiat_currency, recipient_name, recipient_country, status, transaction_type, created_at, completed_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    return reply('transactions', data ?? [], error);
  });
}
