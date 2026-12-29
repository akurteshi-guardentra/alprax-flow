import { withParts } from '@/lib/language';

/** Shown once VITE_SUPPORT_EMAIL is set. The app stores need an address that works without signing in. */
export function SupportAddress() {
  const email = import.meta.env.VITE_SUPPORT_EMAIL;
  if (!email) return null;
  return <p className="mt-3">{withParts('Questions, or you can\'t sign in? Write to {email}.', { email: <a className="font-semibold text-app-link underline" href={`mailto:${email}`}>{email}</a> })}</p>;
}
