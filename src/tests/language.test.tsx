import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageField } from '@/components/profile/form-fields/LanguageField';
import { chooseLanguage, currentLanguage, dateText, LANGUAGES, preferredLanguage, serverText, showLanguage, t, useLanguage } from '@/lib/language';
import german from '@/lib/language/de';
import albanian from '@/lib/language/sq';
import { countryText, toPerson } from '@/lib/people-text';
import { groupByMonth, transferAmountText, transferDetail, type TransferRow } from '@/lib/transfer-display';
import Welcome from '@/pages/Welcome';

const speaks = (...languages: string[]) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
const App = ({ children }: { children: () => React.ReactNode }) => { useLanguage(); return <MemoryRouter>{children()}</MemoryRouter>; };

beforeEach(() => localStorage.clear());
afterEach(async () => { vi.restoreAllMocks(); await act(() => showLanguage('en')); });

describe('the translations', () => {
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

  it.each([['German', german], ['Albanian', albanian]] as const)('%s keeps every {name} and leaves nothing empty', (_name, words) => {
    for (const [english, text] of Object.entries(words)) {
      expect(text.trim(), english).not.toBe('');
      expect(holes(text), english).toEqual(holes(english));
    }
  });

  it('has no text that the app no longer uses', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file) && !/^(tests|lib.language.(de|sq))/.test(file));
    const source = files.map(file => readFileSync(join('src', file), 'utf8')).join('\n').replace(/\\'/g, "'");
    // What the sign-in server can answer is written only in the dictionaries.
    const server = ['Invalid login credentials', 'Email not confirmed', 'User already registered', 'Signups not allowed for this instance', 'Email rate limit exceeded', 'Request rate limit reached'];
    const unused = Object.keys(german).filter(text => !server.includes(text) && ![`'${text}'`, `"${text}"`].some(quoted => source.includes(quoted)));
    expect(unused).toEqual([]);
  });
});

describe('which language is shown', () => {
  it('starts with the first one of the phone that Alprax speaks', () => {
    speaks('fr-FR', 'de-AT', 'en-US');
    expect(preferredLanguage()).toBe('de');
    speaks('sq-XK');
    expect(preferredLanguage()).toBe('sq');
  });

  it('is English for an English browser and for any other language', () => {
    speaks('en-US', 'de');
    expect(preferredLanguage()).toBe('en');
    speaks('fr-FR', 'it');
    expect(preferredLanguage()).toBe('en');
  });

  it('keeps what was chosen on this device, and ignores anything else stored there', async () => {
    speaks('de-DE');
    await chooseLanguage('sq');
    expect(preferredLanguage()).toBe('sq');
    expect(document.documentElement.lang).toBe('sq');
    localStorage.setItem('alprax:language', 'xx');
    expect(preferredLanguage()).toBe('de');
  });

  it('shows the last choice when two are made quickly', async () => {
    await Promise.all([showLanguage('de'), showLanguage('sq'), showLanguage('en')]);
    expect(currentLanguage()).toBe('en');
    expect(t('Send')).toBe('Send');
  });
});

describe('changing it', () => {
  it('changes the welcome page at once, in both directions', async () => {
    render(<App>{() => <Welcome />}</App>);
    fireEvent.click(screen.getByRole('button', { name: 'Shqip' }));
    expect(await screen.findByRole('button', { name: 'Krijo llogari' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Shqip' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByRole('button', { name: 'Create account' })).toBeInTheDocument();
  });

  it('keeps what was typed', async () => {
    render(<App>{() => <label>{t('Email')}<input /></label>}</App>);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'arta@example.com' } });
    await act(() => showLanguage('de'));
    expect(screen.getByLabelText('E-Mail')).toHaveValue('arta@example.com');
  });

  it('is offered in the profile, and saved there too', async () => {
    const setProfile = vi.fn();
    render(<LanguageField profile={{ id: 'a', preferred_language: 'en' } as never} setProfile={setProfile} />);
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(LANGUAGES.map(([, name]) => name));
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'de' } });
    expect(setProfile).toHaveBeenCalledWith({ id: 'a', preferred_language: 'de' });
    await waitFor(() => expect(screen.getByLabelText('Sprache')).toHaveValue('de'));
    expect(localStorage.getItem('alprax:language')).toBe('de');
  });
});

describe('texts with something in them', () => {
  const row = { id: '1', transaction_type: 'sent', status: 'completed', created_at: '2026-12-03T10:05:00', fiat_amount: 20, fiat_currency: 'EUR', recipient_country: 'Kosovo' } as TransferRow;
  const today = { currency: 'EUR', rate: 0 } as const;

  it('writes dates, countries and people in Albanian', async () => {
    await showLanguage('sq');
    expect(dateText(new Date('2026-12-03T10:05:00'), 'time')).toBe('3 dhjetor 2026, 10:05');
    expect(transferDetail(row)).toBe('Kosovë, 3 dhjetor');
    expect(groupByMonth([row], today, new Date('2027-01-02'))[0].label).toBe('dhjetor 2026');
    expect(toPerson('Arta', 'XK')).toBe('Për Arta, Kosovë');
  });

  it('writes them in German', async () => {
    await showLanguage('de');
    expect(transferDetail({ ...row, recipient_country: null })).toBe('Gesendet am 3. Dez.');
    expect(groupByMonth([row], today, new Date('2026-12-30'))[0].label).toBe('Dezember');
    expect(transferAmountText({ ...row, fiat_amount: null, amount: 10, from_asset: 'XLM' } as unknown as TransferRow, { currency: 'EUR', rate: 0.5 })).toMatch(/^etwa /);
    expect(countryText('Japan')).toBe('Japan');
  });

  it('never fills a text with something written inside a name', async () => {
    expect(t('{name} gets', { name: '{name} $& {amount}' })).toBe('{name} $& {amount} gets');
  });

  it("uses our own words when the server's aren't known in the language", async () => {
    const odd = new Error('Something odd');
    expect(serverText(odd, 'Failed to login')).toBe('Something odd');
    await showLanguage('de');
    expect(serverText(odd, 'Failed to login')).toBe('Die Anmeldung hat nicht geklappt');
    expect(serverText(new Error('Invalid login credentials'), 'Failed to login')).toBe('E-Mail oder Passwort ist falsch');
  });
});
