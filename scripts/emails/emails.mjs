// The emails Supabase sends for the app, in Albanian, German and English.
//
// Supabase fills them in with Go templates. The language is the one kept in the
// person's sign-in details (src/lib/shown-profile.ts). Anyone can write anything
// into those details, also about somebody else's address, so an email only
// compares the language and never prints a name or any other detail.
const pick = ({ en, de, sq }) => `{{ $l := "" }}{{ with .Data }}{{ $l = printf "%v" .language }}{{ end }}{{ if eq $l "sq" }}${sq}{{ else if eq $l "de" }}${de}{{ else }}${en}{{ end }}`;
const code = '<p style="margin:0 0 24px;font-size:34px;font-weight:800;letter-spacing:.2em">{{ .Token }}</p>';
const button = label => `<p style="margin:0 0 24px"><a href="{{ .ConfirmationURL }}" style="display:inline-block;padding:16px 28px;border-radius:99px;background:#cf2946;color:#ffffff;font-weight:700;text-decoration:none">${label}</a></p>`;

/** One language of one email: a heading, what it is about, the button or code, and what to do if it wasn't you. */
const body = (lang, [title, text, action, last]) => `<div lang="${lang}">
<h1 style="margin:0 0 12px;font-size:26px;line-height:1.2">${title}</h1>
<p style="margin:0 0 24px">${text}</p>
${action ? `${action}\n` : ''}<p style="margin:0;font-size:14px;color:#765a75">${last}</p>
</div>`;
const page = texts => `<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;padding:24px 12px;background:#fbe8dc">
<div style="max-width:480px;margin:0 auto;padding:32px 28px;border-radius:28px;background:#fffaf2;color:#3b1a3f;font:16px/1.5 'Trebuchet MS',Arial,sans-serif">
<p style="margin:0 0 24px;font-size:20px;font-weight:800">Alprax</p>
${pick({ en: body('en', texts.en), de: body('de', texts.de), sq: body('sq', texts.sq) })}
</div>
</body>
</html>`;

const ignore = {
  en: "If this wasn't you, you don't have to do anything.",
  de: 'Wenn du das nicht warst, musst du nichts tun.',
  sq: 'Nëse nuk ishe ti, nuk ke nevojë të bësh asgjë.',
};
const act = {
  en: 'If this wasn\'t you, open Alprax, choose "Forgot your password?" and set a new one right away.',
  de: 'Wenn du das nicht warst, öffne Alprax, wähle „Passwort vergessen?“ und lege sofort ein neues fest.',
  sq: 'Nëse nuk ishe ti, hap Alprax, zgjidh „Harrove fjalëkalimin?“ dhe vendos menjëherë një të ri.',
};

/** Emails with a link or code. The names are the ones Supabase uses. */
const asked = {
  confirmation: {
    subject: { en: 'Confirm your email', de: 'Bestätige deine E-Mail', sq: 'Konfirmo emailin tënd' },
    en: ['Confirm your email', 'Tap the button to finish opening your Alprax account.', button('Confirm my email'), ignore.en],
    de: ['Bestätige deine E-Mail', 'Tippe auf den Knopf, um dein Alprax-Konto fertig zu eröffnen.', button('E-Mail bestätigen'), ignore.de],
    sq: ['Konfirmo emailin tënd', 'Shtyp butonin për ta përfunduar hapjen e llogarisë tënde në Alprax.', button('Konfirmo emailin'), ignore.sq],
  },
  recovery: {
    subject: { en: 'Choose a new password', de: 'Wähle ein neues Passwort', sq: 'Zgjidh një fjalëkalim të ri' },
    en: ['Choose a new password', 'Someone asked for a new password for your Alprax account. Tap the button to choose one.', button('Choose a new password'), ignore.en],
    de: ['Wähle ein neues Passwort', 'Jemand hat ein neues Passwort für dein Alprax-Konto angefragt. Tippe auf den Knopf, um eines zu wählen.', button('Neues Passwort wählen'), ignore.de],
    sq: ['Zgjidh një fjalëkalim të ri', 'Dikush kërkoi një fjalëkalim të ri për llogarinë tënde në Alprax. Shtyp butonin për ta zgjedhur.', button('Zgjidh fjalëkalimin e ri'), ignore.sq],
  },
  magic_link: {
    subject: { en: 'Your sign-in link', de: 'Dein Anmeldelink', sq: 'Lidhja jote për hyrje' },
    en: ['Sign in to Alprax', 'Tap the button to sign in. The link works once.', button('Sign in'), ignore.en],
    de: ['Bei Alprax anmelden', 'Tippe auf den Knopf, um dich anzumelden. Der Link funktioniert einmal.', button('Anmelden'), ignore.de],
    sq: ['Hyr në Alprax', 'Shtyp butonin për të hyrë. Lidhja punon vetëm një herë.', button('Hyr'), ignore.sq],
  },
  invite: {
    subject: { en: "You're invited to Alprax", de: 'Du bist zu Alprax eingeladen', sq: 'Ke një ftesë nga Alprax' },
    en: ["You're invited to Alprax", 'Tap the button to open your account.', button('Open my account'), "If you didn't expect this, you don't have to do anything."],
    de: ['Du bist zu Alprax eingeladen', 'Tippe auf den Knopf, um dein Konto zu eröffnen.', button('Konto eröffnen'), 'Wenn du das nicht erwartet hast, musst du nichts tun.'],
    sq: ['Ke një ftesë nga Alprax', 'Shtyp butonin për të hapur llogarinë tënde.', button('Hap llogarinë'), 'Nëse nuk e prisje këtë, nuk ke nevojë të bësh asgjë.'],
  },
  email_change: {
    subject: { en: 'Confirm your new email', de: 'Bestätige deine neue E-Mail', sq: 'Konfirmo emailin e ri' },
    en: ['Confirm your new email', 'Tap the button to use this new email for your Alprax account.', button('Confirm the new email'), ignore.en],
    de: ['Bestätige deine neue E-Mail', 'Tippe auf den Knopf, um diese neue E-Mail für dein Alprax-Konto zu verwenden.', button('Neue E-Mail bestätigen'), ignore.de],
    sq: ['Konfirmo emailin e ri', 'Shtyp butonin për ta përdorur këtë email të ri për llogarinë tënde në Alprax.', button('Konfirmo emailin e ri'), ignore.sq],
  },
  reauthentication: {
    subject: { en: 'Your Alprax code', de: 'Dein Alprax-Code', sq: 'Kodi yt për Alprax' },
    en: ['Your code', "Type it in Alprax to go on. Never give it to anyone. We won't ask you for it.", code, ignore.en],
    de: ['Dein Code', 'Gib ihn in Alprax ein, um weiterzumachen. Gib ihn nie weiter. Wir fragen dich nie danach.', code, ignore.de],
    sq: ['Kodi yt', "Shkruaje në Alprax për të vazhduar. Mos ia jep askujt. Ne nuk do të ta kërkojmë kurrë.", code, ignore.sq],
  },
};

/** Emails that only tell a person what changed. */
const told = {
  password_changed: {
    subject: { en: 'Your password was changed', de: 'Dein Passwort wurde geändert', sq: 'Fjalëkalimi yt u ndryshua' },
    en: ['Your password was changed', 'You can now sign in to Alprax with the new one.', '', act.en],
    de: ['Dein Passwort wurde geändert', 'Du kannst dich bei Alprax jetzt mit dem neuen anmelden.', '', act.de],
    sq: ['Fjalëkalimi yt u ndryshua', 'Tani mund të hysh në Alprax me fjalëkalimin e ri.', '', act.sq],
  },
  email_changed: {
    subject: { en: 'Your email was changed', de: 'Deine E-Mail wurde geändert', sq: 'Emaili yt u ndryshua' },
    en: ['Your email was changed', 'Your Alprax account now uses another email address.', '', act.en],
    de: ['Deine E-Mail wurde geändert', 'Dein Alprax-Konto verwendet jetzt eine andere E-Mail-Adresse.', '', act.de],
    sq: ['Emaili yt u ndryshua', 'Llogaria jote në Alprax përdor tani një adresë tjetër emaili.', '', act.sq],
  },
  mfa_factor_enrolled: {
    subject: { en: 'Sign-in codes are on', de: 'Anmeldecodes sind an', sq: 'Kodet e hyrjes janë aktive' },
    en: ['Sign-in codes are on', 'From now on, Alprax asks for a code from your app when you sign in.', '', act.en],
    de: ['Anmeldecodes sind an', 'Ab jetzt fragt Alprax beim Anmelden nach einem Code aus deiner App.', '', act.de],
    sq: ['Kodet e hyrjes janë aktive', 'Tani e tutje, kur hyn, Alprax kërkon një kod nga aplikacioni yt.', '', act.sq],
  },
  mfa_factor_unenrolled: {
    subject: { en: 'Sign-in codes are off', de: 'Anmeldecodes sind aus', sq: 'Kodet e hyrjes janë çaktivizuar' },
    en: ['Sign-in codes are off', 'Alprax no longer asks for a code when you sign in.', '', act.en],
    de: ['Anmeldecodes sind aus', 'Alprax fragt beim Anmelden nicht mehr nach einem Code.', '', act.de],
    sq: ['Kodet e hyrjes janë çaktivizuar', 'Alprax nuk kërkon më kod kur hyn.', '', act.sq],
  },
};

/** The settings for Supabase's auth config. */
export const settings = Object.fromEntries([
  ...Object.entries(asked).flatMap(([name, texts]) => [[`mailer_subjects_${name}`, pick(texts.subject)], [`mailer_templates_${name}_content`, page(texts)]]),
  ...Object.entries(told).flatMap(([name, texts]) => [[`mailer_subjects_${name}_notification`, pick(texts.subject)],
    [`mailer_templates_${name}_notification_content`, page(texts)], [`mailer_notifications_${name}_enabled`, true]]),
]);
