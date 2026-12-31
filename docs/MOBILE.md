# iPhone and Android apps

The apps are the web app itself, packed with Capacitor 9. They carry the built files inside and never load a remote site. They use the dev site's test system and test money (`.env.app`).

## Build

The phone tools need Node 24; the website stays on the version in `.nvmrc`.

```sh
npm ci --ignore-scripts
npm run build:app
npx cap sync
cd android && ./gradlew assembleDebug     # Android app, needs JDK 21 and the Android SDK
open ios/App/App.xcodeproj                # iPhone app, needs a Mac with Xcode 27
```

GitHub does all of this in `.github/workflows/mobile.yml`, free of charge while the repository is public. Each run keeps the Android app (`alprax-android-test-app`) and pictures of both apps. Each run signs with a new test key, so remove the old test app before installing a newer one.

`mobile/run-tests.sh` tries the apps on an emulator and a simulator: first start, languages, sign-in, staying signed in, unlocking and signing out.

To check on a real Android phone: with TalkBack on, the screens must be read out right after unlocking. Android's own unlock window covers the page while it is being built, and a screen reader then often got an empty page. So the Android app loads the page again after the first unlock (`src/lib/native/start-again.ts`). To count how often the page can be read, start the workflow by hand with `unlocks`, such as 16.

## What differs from the website (`src/lib/native/`)

- **Sign-in** is kept in the Keychain or the Android Keystore, is deleted on sign-out and does not survive a reinstall. Android backups leave everything out.
- **App lock**: asks for fingerprint, face or phone code on start and after a minute away. On by default; Profile > Sign-in and safety turns it off. `confirmOnDevice()` asks the same before a payment.
- **Addresses**: the apps' pages live at `https://localhost` (Android) and `capacitor://localhost` (iPhone). The payment server must list both in `ALPRAX_ALLOWED_ORIGINS`, after the website.
- **Links** for others always use `VITE_SITE_URL`, through `absoluteAppUrl()`. The apps never take a sign-in from a link, because any app on the phone can send one: password and confirmation links finish on the website.
- The list of recent apps shows no balances or names.

## Before the stores

Accounts, keys, store pages and tester versions: [STORES.md](STORES.md). Also open:

1. Website links that open the app: `/.well-known/assetlinks.json` with the Android key's fingerprint, and `/.well-known/apple-app-site-association` plus the Associated Domains entitlement with the Apple team's ID. Until then links open the website.
2. Notices while the app is closed: see the last section.

## Notices while the app is closed

A person turns them on under Profile > Notifications, on each device. They hang on the sign-in: signing out ends them. They say "Money arrived" and never a name or an amount, because Google and Apple can read them and they show on a locked screen.

| Where | Works | What it still needs |
| --- | --- | --- |
| Browsers on computers and Android | yes | nothing, no account |
| iPhone, website added to the Home Screen | yes, from iOS 16.4 | nothing, no account |
| Android app | built, switched off | a Firebase project, free, with a Google account |
| iPhone app | built, switched off | the paid Apple Developer account |

How it works: a new row in `account_service.notices` makes the database call the function `phone-notices` with a ticket that works once (`20261230210000_phone_notices.sql`). `scripts/verify/phone-notices.test.mjs` tests all of it, and the workflow "Real notices" sends one through Google to a real Chrome.

**Android app.** In the [Firebase console](https://console.firebase.google.com) make a project and add an Android app with the package `com.alprax.app`.

1. The file `google-services.json` becomes the GitHub secret `ANDROID_GOOGLE_SERVICES` in the environment `stores`.
2. Under Project settings > Service accounts, make a private key. The whole file becomes the Supabase secret `PUSH_ANDROID_ACCOUNT`. It can send notices to everyone, so it never goes into GitHub.
3. Set the GitHub repository variable `PHONE_NOTICES` to `android` (or `android,iphone`).

**iPhone app.** In the Apple Developer account, make a key with "Apple Push Notifications service" for production. Supabase secrets: `PUSH_APPLE_KEY` (the whole .p8 file), `PUSH_APPLE_KEY_ID`, `PUSH_APPLE_TEAM_ID`. Then add `iphone` to `PHONE_NOTICES`.

An app that was built without `PHONE_NOTICES` hides the switch. Neither app has been tried with a real key yet.
