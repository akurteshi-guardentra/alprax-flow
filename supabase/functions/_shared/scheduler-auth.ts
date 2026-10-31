/** Authorize before invoking any privileged scheduler work. */
export function withSchedulerAuthorization(
  request: Request,
  secret: string | undefined,
  process: () => Promise<Response>,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Promise.resolve(new Response('Method not allowed', {
      status: 405, headers: { Allow: 'POST' },
    }));
  }
  if (!secret || !secret.trim() || request.headers.get('Authorization') !== `Bearer ${secret}`) {
    return Promise.resolve(new Response('Unauthorized', { status: 401 }));
  }
  return process();
}
