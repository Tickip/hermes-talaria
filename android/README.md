# Talaria for Android

A small app that opens your Hermes web app full screen, like an installed app:
one icon, always the same session, and it reopens where you left off.

It works with:
- the official **Hermes Webapp**: `http://<server>:9120/`
- **Talaria**: `http://<server>:9119/dashboard-plugins/talaria/app/index.html`

## Install

1. On your phone, open the latest release:
   https://github.com/Tickip/hermes-talaria/releases/tag/android-latest
2. Download `talaria-android.apk` and open it. Android asks to allow installs from
   your browser the first time.
3. Open **Talaria**, enter your server address (or tap a preset), and sign in.

Long-press the app icon for **Server settings** and **Reload**.

## What it does

- Full-screen WebView, no browser bars or tabs
- Remembers the last page and returns to it after Android closes the app
- Back button goes back inside the app; at the start it leaves the app running
- Picture uploads through the system picker
- Downloads (including ones the page generates) saved to Downloads
- Links to other sites open in your normal browser
- Microphone permission for pages that ask for it

## Build

```bash
cd android
./gradlew assembleRelease
# app/build/outputs/apk/release/app-release.apk
```

GitHub Actions builds every change under `android/` and updates the
`android-latest` release.

The signing key in `keystore/` is a fixed, non-secret key so each new build
installs over the previous one. Replace it (and keep the new one out of git) if
you ever publish the app.
