/** The same rule as the database (supabase/migrations/20261226150000_usernames.sql). */
const NAME = /^[a-z][a-z0-9]*([._][a-z0-9]+)*$/;

/** What was typed, without the @ and in small letters. */
export const cleanUsername = (typed: string) => typed.trim().replace(/^@+/, '').toLowerCase();
export const isUsername = (name: string) => name.length >= 3 && name.length <= 20 && NAME.test(name);
