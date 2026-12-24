/** `docker stop` can return before a `--rm` container is gone, so wait for removal.
 * Resolves to the last listing: empty once removed, or the leftover IDs at the deadline.
 */
export async function waitForRemoval(list, { timeoutMs = 15000, intervalMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let remaining = await list();
  while (remaining !== '' && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, intervalMs));
    remaining = await list();
  }
  return remaining;
}
