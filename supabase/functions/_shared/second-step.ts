/**
 * Call this only after auth.getUser(token) accepted the same token. That call
 * proves the token is genuine, so its sign-in level can then be read directly.
 */
export function secondStepMissing(token: string, user: { factors?: ReadonlyArray<{ status: string }> | null }): boolean {
  if (!user.factors?.some(factor => factor.status === 'verified')) return false;
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '='))).aal !== 'aal2';
  } catch {
    return true;
  }
}
