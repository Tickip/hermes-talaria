# Ideas

A running list of things Talaria could do. Add to it, cross things off, delete
what no longer appeals. When an idea gets built, move it to
[ROADMAP.md](ROADMAP.md) under **Done** with its version.

Rough priority within each group: top first.

## Working faster

- **Saved prompts.** One-tap snippets for things typed often ("Reevaluate",
  "run it now", "check the nightly"), from a button next to the message box.
- **Quote part of a reply.** Select a few words or lines in a reply and a
  Quote button appears; just that selection goes into the message box as a
  quote (> …), ready to ask about it. Whole-message quoting is the fallback
  when nothing is selected.

## Trust

- **"Last heard from Hermes" indicator.** If a chat gets nothing for a while
  during a turn, say so in the chat, so a frozen chat is obvious instead of
  looking normal.
- **Show when a chat is waiting on a background job.** When Hermes has ended
  its turn but a job it started with `notify_on_complete` is still running,
  say so in the chat ("waiting for: nightly run, 42 min"), so it's clear Hermes
  will come back by itself.
- **Calmer background checks in long turns.** The longer a turn stays silent,
  the less often Talaria asks Hermes how it's going. Less battery and less load
  during multi-hour tool runs.

## Android

- **Home-screen widget.** What's running and what needs you, at a glance.
- **Notification when a background process finishes.** For example a long build
  Hermes started in the background exits (Hermes tracks `notify_on_complete`).

## Before going public

- **Signing secrets in GitHub** (`ANDROID_KEYSTORE_B64`,
  `ANDROID_KEYSTORE_PASSWORD`) so every change publishes the APK by itself.
- **Proper README.** Screenshots, what it does, install steps, which Hermes
  version it needs.
- **First-run setup** that finds the server and signs in smoothly for people
  who aren't the author.
- **Costs for paid models.** The usage screen already shows them when Hermes has
  a price; check it with a real paid provider.

## Reported to Hermes (or worth reporting)

Drafted as issues; post them on `NousResearch/hermes-agent` when ready.

- Answering a question on one device doesn't tell the other devices.
- A queued message can't be withdrawn or sent early without stopping the turn
  (desktop/TUI chats only; gateway chats can).
- The compaction "STILL IN PROGRESS" restatement has no `display_kind`.

## Decided against

- **Approve/Deny buttons in notifications.** Requests are often long; the full
  text should be read in the app before answering. The notification shows a
  read-only summary instead.
- **"Steer it now" for a queued message.** Hermes would still run the queued
  copy afterwards (a duplicate turn). Sending now stops the turn instead.
