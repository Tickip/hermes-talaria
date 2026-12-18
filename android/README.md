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

Long-press the app icon for **Server settings**, **Reload** and **Updates**
(check for a newer version of the app).

After this first install the app updates itself (see below), from version 0.6.0
on. Version 0.5.0 and older have no updater: install 0.6.0 by hand once.

## What it does

- Full-screen WebView, no browser bars or tabs
- Remembers the last page and returns to it after Android closes the app
- Back button goes back inside the app; at the start it leaves the app running
- Picture uploads through the system picker
- Downloads (including ones the page generates) saved to Downloads
- Links to other sites open in your normal browser
- **Home-screen widget**: long-press the home screen → Widgets → Talaria. Shows
  how many chats need you or are working, and up to three of them (tap one to
  open it). Kept current by the notification watcher, so notifications must be on.
- **App lock** (Server settings → App lock): asks for your fingerprint, face or
  screen lock when you open the app, every time or after 1, 5 or 15 minutes
  away. Notifications keep arriving while it is locked.
- **Share to Talaria**: share text, a link, pictures or files from any app, pick
  the chat (or a new one), and it lands in that chat's message box. Nothing is
  sent until you press Send. Up to 25 MB per file, 40 MB per share. Needs the
  app to be pointed at Talaria (not the Hermes Webapp).
- Microphone permission for pages that ask for it
- **Notifications** when Hermes needs you (approval, question, password) or a
  reply finishes, even with the app closed (see below)
- **Updates itself** when a newer build is published (see below)

## Updates

The app checks the `android-latest` release on GitHub for a newer version of
itself when you open it or come back to it (at most once an hour). When there is
one, a bar at the top says **New app version x.y.z available**; the page moves
down for it rather than being covered, so the message box stays usable. Tap
**Update** to download it, or **×** to hide the bar until a newer version than
that one is posted. **Updates** (long-press the icon) or **Server settings →
Check for updates** checks right away and brings a hidden version back.

Before handing the download to Android it checks that it is Talaria, newer than
what is installed, and signed with the same key; anything else is deleted. The
first time, Android asks you to allow Talaria to install apps, and it always asks
you to confirm the install itself: that last tap is Android's and cannot be
skipped for an app from outside the Play Store.

This updates the app, the native shell around the page. The chat screen itself
(Talaria or the Hermes Webapp) comes from your server and updates when you run
`./install.sh` there, not through the app.

## Notifications

The app keeps one light connection to your Hermes dashboard in the background
and checks which chats are running. It talks to Hermes directly over your own
network (your WireGuard tunnel when you are out); nothing goes through Google
or any other service, and nothing needs installing on the server.

- **Hermes needs you** · *chat name*: an approval, question or password prompt
  is waiting. A moment later the notification shows a short read-only summary
  (for example "Approve: stop/restart system service · sudo systemctl restart
  auditor-console"). There are deliberately no Approve/Deny buttons: tap it and
  read the full request in Talaria before answering. It disappears by itself
  once the prompt is answered anywhere (phone or desktop).
- **Hermes finished** · *chat name*: a reply is ready (can be turned off).
- Nothing is shown while the app is on screen: you can already see it.

The first time, Android asks to allow notifications. In **Server settings**
(long-press the icon) you can turn them off, choose whether finished replies
notify, and tap **Let it run in the background** so Android's battery saver does
not pause the connection. Android also shows a quiet "Talaria" notification while
the connection runs (a rule for background apps); long-press it and turn that
category off to hide it.

Battery: the phone only stays awake while Hermes is working on something, so a
question asked mid-turn is noticed within about 10 seconds. When everything is
idle it sleeps until Hermes pushes a change.

It signs in with the same login as the app: if you sign out, notifications pause
until you sign in again. The dashboard address is worked out from the server
address (Talaria's own address, or port 9119 on the same machine for the Hermes
Webapp); you can set it in settings if yours differs.

## Build

```bash
cd android
./gradlew testDebugUnitTest   # includes the watcher against the mock Hermes (needs Node and `npm ci`)
./gradlew assembleRelease
# app/build/outputs/apk/release/app-release.apk
```

GitHub Actions builds every change under `android/` and updates the
`android-latest` release: `talaria-android.apk` and `version.json`
(`{"versionCode": N, "versionName": "x.y.z"}`, read from
`app/build.gradle.kts`), which installed apps check for updates. Raise
`versionCode` and `versionName` there for every release you want phones to be
offered; only builds signed with the release key are published.

### Signing

Release builds are signed with a key kept outside the repository, so each new
build installs over the previous one. CI reads it from two repository secrets:

- `ANDROID_KEYSTORE_B64`: the keystore file, base64-encoded
- `ANDROID_KEYSTORE_PASSWORD`: its password (store and key)

Locally, set `TALARIA_KEYSTORE=/path/to/talaria.jks` and
`TALARIA_KEYSTORE_PASSWORD=...` before `./gradlew assembleRelease`. Without them
the build is signed with the Android debug key, which cannot update an app
installed from the release.
