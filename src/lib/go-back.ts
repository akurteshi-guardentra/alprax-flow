import type { NavigateFunction } from 'react-router-dom';

/** To the page before, or to the given one for people who came straight here from a link. */
export function goBackOr(navigate: NavigateFunction, page: string): void {
  if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1);
  else navigate(page);
}
