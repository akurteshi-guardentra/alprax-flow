import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** What the stores take at most. Longer texts are refused when the page is filled in. */
const longest: Record<string, number> = { 'name.txt': 30, 'subtitle.txt': 30, 'short_description.txt': 80, 'keywords.txt': 100, 'description.txt': 4000 };
const folder = 'mobile/store/texts';

it('has store texts that fit, in every language', () => {
  expect(readdirSync(folder).sort()).toEqual(['de-DE', 'en-US', 'sq']);
  for (const language of readdirSync(folder)) for (const file of readdirSync(`${folder}/${language}`)) {
    const text = readFileSync(`${folder}/${language}/${file}`, 'utf8').trim();
    expect(text.length, `${language}/${file}`).toBeGreaterThan(0);
    expect(text.length, `${language}/${file}`).toBeLessThanOrEqual(longest[file]);
  }
});
