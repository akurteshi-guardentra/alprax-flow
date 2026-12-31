# Google Play and the App Store

How the phone apps get to testers, and later to everyone. Store rules were read on 2026-12-29 on Apple's and Google's own pages; read them again before each step. Building and testing the apps: [MOBILE.md](MOBILE.md).

## What only the owner can do

1. **Check the name.** `Alprax` is also a medicine sold by Torrent Pharma. The store name can change, but `com.alprax.app` can't after the first upload.
2. **A D-U-N-S number** for the registered company, free. Apple: [up to 5 business days, plus 2](https://developer.apple.com/help/account/membership/D-U-N-S/). Google: [up to 30 days](https://support.google.com/googleplay/android-developer/answer/13628312).
3. **Both accounts as an organisation**, not as a person. Money and wallet apps must be: Apple rules [3.1.5(i) and 5.1.1(ix)](https://developer.apple.com/app-store/review/guidelines/), Google [Play Console Requirements](https://support.google.com/googleplay/android-developer/answer/10788890). Apple costs 99 USD a year and needs a company website and an email at its domain. Google costs 25 USD once.
4. **A support address.** Put it in `.env.app` as `VITE_SUPPORT_EMAIL`, and the app shows it on Help, Privacy and "Close your account".

## Test money stays with testers

Apple keeps [demos and trial versions](https://developer.apple.com/app-store/review/guidelines/) (2.2) out of the App Store, and money services need their licence where they are offered (3.2.1(viii)). So the version with test money is for TestFlight and Google's internal test. The public one waits for real money.

| | Who | Review |
| --- | --- | --- |
| [Google internal test](https://support.google.com/googleplay/android-developer/answer/9845334) | 100 people by email | none as a rule, ready within minutes |
| [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/), own team | 100 people with access to the account | none |
| TestFlight, outsiders | 10,000 people | the first build; a build works for 90 days |

Testers also need an Alprax account: sign-ups on the test system are closed.

## Making a version

GitHub > Actions > **Phone apps** > Run workflow > branch `develop`, tick **store**. The version counts up by itself.

- **Android**: the file `alprax-google-play` on the run's page. Upload it in the Play Console under Testing > Internal testing.
- **iPhone**: goes to TestFlight by itself.

The keys are secrets of the GitHub environment `stores` (Settings > Environments; allow only the branch `develop`). While they are missing, both versions are still built as a trial, but the stores would refuse them. Signing with real keys and the upload to TestFlight are untested until then.

| Secret | From |
| --- | --- |
| `ANDROID_UPLOAD_KEY`, `ANDROID_UPLOAD_KEY_PASSWORD` | the commands below |
| `APPLE_API_KEY` (the whole `.p8` file), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID` | App Store Connect > Users and Access > Integrations, a team key with the role Admin, so that Apple keeps the certificate |
| `APPLE_TEAM_ID` | developer.apple.com > Membership |

Apple also needs the app itself first: App Store Connect > Apps > New App, with the bundle ID `com.alprax.app`.

The Android upload key, made once on the owner's own computer. Keep `upload.p12` and its password in a password manager. If they get lost, Google can reset them.

```sh
openssl req -x509 -newkey rsa:4096 -days 10000 -subj "/CN=Alprax" -keyout upload.key -out upload.crt
openssl pkcs12 -export -name upload -inkey upload.key -in upload.crt -out upload.p12
base64 < upload.p12        # this text is ANDROID_UPLOAD_KEY, the export password is ANDROID_UPLOAD_KEY_PASSWORD
```

## Store page

- Texts: `mobile/store/texts/`. Apple has no Albanian store page, Google has.
- Pictures: `npm run build:app && node mobile/store/pictures.mjs`. The people in them are invented. One size fits both stores. Google also takes `feature-graphic.png` and `public/icon-512.png`.
- The iPhone app is for iPhones only. An iPad version needs its own pictures, and can't be taken away again once it is out.
- Privacy policy: `<site>/privacy`. Closing an account: `<site>/delete-account`. Help: `<site>/help`.

## What to answer in the store forms

What the app does today. Whoever submits it answers for it, so go through it with the lawyer.

**Privacy** (Apple "App Privacy", Google "Data safety", `PrivacyInfo.xcprivacy`, and the page `src/pages/Privacy.tsx`; change them together). All of it belongs to the person's account, is needed for the app to work, is sent encrypted, and nothing is used for ads or tracking:

- Name, email address, phone number (if added), user ID
- Payments and balance, saved people, messages to support
- Sign-ins: when, from which internet address and on which device
- Bills: example customer numbers only, what was paid
- If the person turns on notices: the phone's address at Google or Apple for them ("Device ID" in both forms, only once `PHONE_NOTICES` is set)
- With the ID check, through Didit: photo of an ID and of the face, home address, phone number. Alprax gets only the result.

Shared with others: payments are public on the Stellar network (amount, time, account numbers).

**Google, financial features**: money transfer. Whether it also counts as a [crypto wallet](https://support.google.com/googleplay/android-developer/answer/16329703), and so needs a licence in some countries, is a question for the lawyer: Alprax keeps each account's key encrypted and signs every payment too.

**Apple, encryption**: the app uses HTTPS and standard encryption for the account's key. Apple asks about it with the first build. The answer isn't stored in the app, because it is the company's legal statement.

**Review login**: both stores need an account that works without a sign-in code or ID check, with some test money and a saved person. Make a new one for them, never test user 1 or 2: the automatic tests use those.

## Before the public version

- The approved terms in `src/lib/terms.ts` (with German and Albanian texts). From then on the app shows them and asks everyone once to agree and confirm that they are 18. This repository is public, so no drafts there
- Real money, licence or partner, and a privacy policy approved by a lawyer
- Its own `.env` file for the live system, `siteHost` in `android/app/build.gradle`, and no "test money" in texts and pictures
- Links that open the app, see [MOBILE.md](MOBILE.md)
- From April 2027 Google wants people to [stay signed in on a new phone](https://support.google.com/googleplay/android-developer/answer/17492799). Alprax asks for the password again on purpose; financial apps can ask for an exemption
- From April 2027 Apple takes only apps [built with the iOS 27 SDK](https://developer.apple.com/app-store/submitting/). Ours are
