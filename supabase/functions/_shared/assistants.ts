/** The assistants a person can connect, by the address they take their code at. Used by the
 * app and by the server. The database keeps the same list (assistants.whose) and decides. */
export type Assistant = 'claude' | 'chatgpt';

export const assistantName: Record<Assistant, string> = { claude: 'Claude', chatgpt: 'ChatGPT' };
export const assistantMaker: Record<Assistant, string> = { claude: 'Anthropic', chatgpt: 'OpenAI' };

export function whoseAddress(address: unknown): Assistant | null {
  if (address === 'https://claude.ai/api/mcp/auth_callback') return 'claude';
  // $ alone would also accept a line break at the end.
  if (typeof address === 'string' && !/\s/.test(address)
    && /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]{1,100})$/.test(address)) return 'chatgpt';
  return null;
}

/** Where the assistants' server is, for a Supabase project's address. */
export const assistantServer = (supabaseUrl: string) => `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/mcp`;

/** What an assistant reads first, to learn where to ask (RFC 8414). The app's site serves it. */
export function signInDirections(site: string, supabaseUrl: string) {
  const server = assistantServer(supabaseUrl);
  return {
    issuer: site,
    authorization_endpoint: `${site}/oauth/consent`,
    token_endpoint: `${server}/token`,
    registration_endpoint: `${server}/register`,
    scopes_supported: ['read'],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
  };
}
