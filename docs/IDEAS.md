# Ideas

A running list of things Talaria could do. Add to it, cross things off, delete
what no longer appeals. When an idea gets built, move it to
[ROADMAP.md](ROADMAP.md) under **Done** with its version.

Rough priority within each group: top first.

## Working faster

- **Saved prompts.** One-tap snippets for things typed often ("Reevaluate",
  "run it now", "check the nightly"), from a button next to the message box.

## Trust

- **"Last heard from Hermes" indicator.** If a chat gets nothing for a while
  during a turn, say so in the chat, so a frozen chat is obvious instead of
  looking normal.
- **Calmer background checks in long turns.** Today, while a turn is running
  and silent, Talaria asks Hermes for the chat's status every 10 seconds (to
  catch missed updates). Back off as the silence grows (10 s → 30 s → 1 min →
  2 min), still checking at once when the app or chat is reopened. Real updates
  are pushed instantly either way; this only cuts redundant checks. App-side
  only; it doesn't change what the AI does.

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
