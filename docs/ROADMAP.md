# Roadmap

Open ideas live in [IDEAS.md](IDEAS.md).

Ideas agreed for Talaria after v0.2.0. Each uses capabilities Hermes already has.
Status: ☐ planned · ◐ in progress · ☑ done

## First batch (done in 0.3.0)

| # | Feature | Notes | Status |
|---|---|---|---|
| 1 | Rename and delete chats | Long-press a chat in the list. `session.title`, `session.delete` (Hermes refuses to delete a running chat). | ☑ |
| 3 | Retry or edit your last message | Rewind the chat to before a message and send again (`prompt.submit` truncate options). | ☑ |
| 7 | Model picker and reasoning effort per chat | Switch model/effort from the phone for the open chat. | ☑ |
| 8 | Steer a running turn | Send a correction while Hermes is working instead of stopping it (`session.steer`). | ☑ |

## Quick wins (done in 0.4.0)

| # | Feature | Notes | Status |
|---|---|---|---|
| 2 | Copy a message or whole reply | Copy button on every message, not just code blocks. | ☑ |
| 4 | Drafts survive | Half-typed text kept per chat across switches and restarts. | ☑ |
| 5 | Timestamps | Subtle time on messages. | ☑ |
| 6 | Send any file | PDFs, text, code (`file.attach`, `pdf.attach`), not just pictures. | ☑ |
| 6b | Paste or drop pictures into the message box | Screenshots and copied images attach instantly. | ☑ |

## Medium (done in 0.5.0)

| # | Feature | Notes | Status |
|---|---|---|---|
| 9 | Queue a message while Hermes is busy | Sent automatically when the turn ends. | ☑ |
| 10 | Approval mode switch | See/change how cautious Hermes is for a chat or profile (`approvals.mode`). | ☑ |
| 11 | Slash commands with autocomplete | The same `/commands` as the CLI. | ☑ |
| 12 | Search inside a chat | Find and jump to a match. | ☑ |
| 13 | Pinned chats | Keep chosen chats at the top of the list. | ☑ |

## Bigger

| # | Feature | Notes | Status |
|---|---|---|---|
| 14 | Push notifications | Phone buzzes when Hermes needs approval or finishes, even with the app closed. Done in the Android app alone (background connection over your network), no server changes. | ☑ (0.7.0, Android 0.2.0) |
| 15 | Usage display | Tokens, context fill and speed per chat (⋮ → Usage and context); tokens per day and per model (list ⋮ → Usage). Cost only shown when Hermes knows a price. | ☑ (0.8.0) |
| 16 | Scheduled jobs view | List ⋮ → Scheduled jobs: status, last/next run, failures, recent runs (open each as a chat), Run now, Stop run, Pause/Resume. Hermes's own scheduler only, not the system crontab. | ☑ (0.10.0) |
| 17 | Background processes | Per chat (⚙ chip / ⋮ → Background processes) with live output and Stop; all chats (list ⋮ → Processes) grouped by chat, with Stop all. | ☑ (0.9.0) |
| 18 | Chat list sidebar | Other chats beside the open one on wide screens, a slide-over drawer on phones; hide/show with « / ☰ or Ctrl+B. | ☑ (0.6.0) |

## Done

| Version | Change |
|---|---|
| 0.21.0 | Context meter: tokens in context against the model's limit, with a tick where Hermes compacts (amber when close, red past it), in each chat's top bar and as a small percentage in the chat list and sidebar |
| 0.22.0 | Works with Hermes's newer session gateway (`dashboard.sessions: gateway`, the default since late 2026): chats open again, approvals and questions arrive as gateway events and are answered with the turn number, stop and steer quote the turn, edit/model/branch go through `session.mutate`, the context meter reads `session.stats`, and the connection check no longer reconnects every 15 s. The older socket keeps working. The mock has a matching strict mode (`MOCK_GATEWAY=1`), and the whole e2e suite runs against both |
| 0.22.1 | Fix for 0.22.0 on real Hermes: its gateway passes verbs it lacks to a legacy fallback, so the old handshake succeeded and Talaria kept speaking the old dialect (chats still failed with invalid_params). Talaria now reads `session_authority` from Hermes's `gateway.ready` frame, like Hermes's own clients; the mock's gateway mode now has the same fallback |
| 0.22.2 | Chats in a profile other than the dashboard's (hostops, discord, voice…) failed on the session gateway with `permission_denied` (field=subscription): only `session.create` named the profile, so the message went to the dashboard's profile, which had never subscribed the chat. Every per-session verb now carries the chat's profile on the session gateway |
| Android 0.6.0 | The Android app updates itself: it checks the android-latest release for a newer version (when opened, at most hourly, or on demand from the Updates shortcut / Server settings), shows a dismissible bar above the page, downloads the APK, checks it is Talaria, newer and signed with the same key, and hands it to Android's installer (you confirm). The chat screen still updates from the server with ./install.sh |
| 0.20.2 | A missing or protected file says so (with its path) instead of a broken link; the chat list menu shows Talaria's version |
| 0.20.1 | Files Hermes points to anywhere on its machine open and download (via Hermes's /api/fs routes; the old /api/files only covers its managed folder) |
| 0.20.0 | "No update from Hermes for 6 min" (or "terminal running for 12 min, no output yet") with Check now; Android home-screen widget showing what needs you and what's working (Android 0.5.0) |
| 0.19.0 | Tool calls in a row share one card (rows slim down as it fills, thinking folded into each row as 💭); a finished background job shows as Hermes's own card instead of a message from you |
| 0.18.0 | What Hermes learned after a reply (skills/memory saved by its self-improvement review) shows as a note after that reply, kept on the device; Hermes's status notices show at the top of the chat |
| 0.17.0 | Subagents: each delegated task shows live in its delegate card (goal, what it's doing, time, tools), with its summary and changed files, a link to its own chat and a Stop button; running ones come back after a reload |
| 0.16.0 | Calmer checks on long silent turns: every 10 s for the first minute, then 30 s, 1 min, 2 min (about 100 checks in 3 hours instead of 1,080) |
| 0.15.0 | Quote a selected part of any message; a notice when a chat is waiting on a background job Hermes will report back on |
| 0.14.0 | Archive chats (and an Archived chats page to read or restore them); Branch from any reply into a new chat |
| 0.13.0 | Search inside every chat's messages; file edits as collapsible diffs; tool calls with full command, output and exit code (collapsible); app lock with fingerprint/face/screen lock (Android 0.4.0) |
| 0.12.2 | A new chat no longer starts with the text of the last new chat you sent |
| 0.12.1 | Hermes compacting a long chat mid-turn no longer makes the turn appear twice; its restated request shows as a quiet note |
| 0.12.0 | Unread dots (Hermes's own read state, shared with the desktop); share to Talaria from other Android apps; notifications say what Hermes is asking (Android 0.3.0) |
| 0.11.0 | Tap a queued message to stop the current turn and send it now |
| 0.10.1 | Approval/question cards answered on another device (or whose turn ended) disappear on the phone |
| 0.10.0 | Scheduled jobs: see, run now, stop, pause and resume Hermes's scheduled jobs |
| 0.9.1 | A correction sent during a long turn no longer makes the turn's prompt and text appear a second time |
| 0.9.0 | Background processes: see, follow output and stop, per chat and across all chats |
| 0.8.0 | Usage: per-chat tokens, context fill and speed; tokens per day and per model |
| 0.7.1 | Chats Hermes closed in the background and reopened (idle timeout, desktop) keep updating; sending in them works; **Reload chat** in the ⋮ menu (or tap the open chat in the sidebar) |
| 0.7.0 | Notifications in the Android app (needs you / finished); opening a chat clears its notification |
| 0.6.0 | Chat list sidebar (wide screens) / drawer (phones) for switching chats |
| 0.5.3 | Going back to the list and into the same chat refreshes it from Hermes |
| 0.5.2 | No duplicated replies after tool calls (late or re-sent commentary, background checks); a desktop-started turn's prompt shows above its reply |
| 0.5.1 | Big chats: no repeated full re-reads (fixes lag and "can't get back in"), final answer always loads after a turn, no duplicated commentary, running tool calls no longer vanish mid-turn |
| 0.5.0 | Queue messages while busy, approval mode and per-chat skip, slash commands with suggestions, search in a chat, pinned chats |
| 0.4.0 | Paste/drop pictures, send any file (PDFs, text, code), drafts that survive, timestamps, copy a reply |
| 0.3.1 | Chat names can be cleared (the rename box no longer refills itself) |
| 0.3.0 | Rename/delete chats, retry/edit last message, model and reasoning picker per chat, steer a running turn |
| 0.2.1 | Self-healing when live updates are missed (stuck "working" after the first message); more space under the last message |
| 0.2.0 | Profile switching |
| 0.1.0 | First release: chat, approvals/questions/passwords that always load, scroll rules, files, pictures, thinking/tool toggles |
