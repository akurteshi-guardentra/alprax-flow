import type { Text } from '@/lib/language';

type Terms = { /** The day the text is from. A new day asks everyone again. */ version: string; parts: [Text, Text][] };

/**
 * The approved terms, or null while there are none. With null the app has no
 * terms page and asks nobody. Put a text here only once the owner has approved
 * it: this repository is public.
 */
export const TERMS = null as Terms | null;
