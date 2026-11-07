# Hermes Talaria — Requirements (draft v0.1)

A small, reliable phone client for one self-hosted Hermes agent. Built first as a
PWA, structured so it can later be wrapped as a native Android app.

## 1. Goals

- Chat with **one** Hermes instance (the user's LLM server), reached over an
  always-on WireGuard tunnel.
- **Approvals and password prompts work in every conversation**, including ones
  started on the desktop.
- **Scrolling never moves unless the user is already at the bottom.**
- Small enough that one person can understand and fix all of it.

## 2. Non-goals (for now)

- Voice, TTS, speech input
- Multiple servers / connection profiles / relay plugin features
- Agent management screens (models, keys, skills, cron, profiles)
- Device control, floating companions, notifications from other apps
- Play Store distribution

## 3. Platform

| Phase | Target | Notes |
|---|---|---|
| 1 | PWA, phone portrait | Installed to the home screen |
| 2 | Responsive layout for tablet and desktop browser | Layout only; no new features |
| 3 | Native Android shell (Capacitor) wrapping the same web code | Adds reliable background notifications |

### Design rule that keeps phase 3 cheap
- `core/`: Hermes protocol client, session state, and approval queue.
  Plain TypeScript, no UI or browser-only APIs.
- `ui/`: rendering only, built on `core`.
- Platform specifics (auth storage, notifications, file save, share) go behind
  a small `platform` interface with a web implementation now and a Capacitor
  implementation later.

## 4. Hosting and auth

Browsers only let a web page talk to Hermes if the page comes from the same
address and port as the Hermes dashboard (CORS and WebSocket Origin checks in
`hermes_cli/web_server.py`). Native apps like hermes-relay are not subject to
this, which is why relay can simply log in over the dashboard port.

**Decision: ship Talaria as a Hermes dashboard plugin.**
- Hermes serves a plugin's `dashboard/` files at
  `http://<server>:<dashboard-port>/dashboard-plugins/talaria/…`
  (`hermes_cli/web_routers/dashboard_ui.py`). That is the same origin as the
  dashboard, so login and the WebSocket just work.
- No reverse proxy and no HTTPS setup are needed. Install = copy the plugin into
  Hermes' plugins folder and enable it.
- Login is the normal Hermes dashboard username/password, the same as relay
  uses. Talaria stores no secrets of its own.
- Limitation: over plain HTTP, Android adds it to the home screen as a shortcut,
  not a full installed PWA, and there is no offline cache. Acceptable for
  phase 1. HTTPS (via a reverse proxy) or the Capacitor app removes this later.
- Phase 3 (native) uses Hermes' native token flow (`/auth/native/token`,
  `/auth/native/refresh`) like relay does.

## 5. Functional requirements

### 5.1 Connection
- R1: Connect to the gateway WebSocket using a single-use ticket from
  `POST /api/auth/ws-ticket` (30 s lifetime, fresh ticket on every attempt).
- R2: Declare support for server requests (`client.capabilities
  {server_requests: true}`); without it, Hermes withdraws approvals sent to this client.
- R3: Reconnect automatically with backoff. On reconnect, re-join the open
  session and restore any pending requests (`open_requests`).
- R4: Show a clear connection state: connected, reconnecting, or logged out.

### 5.2 Sessions
- R5: Full session list with title, last activity and a live/running indicator,
  newest first, loaded page by page.
- R6: Search sessions by title (full-text search if the API supports it).
- R7: New chat; rename; delete (Hermes refuses to delete a live session, so show
  that error plainly).
- R8: **Opening a session joins it** (`session.activate` for a live session,
  `session.resume` otherwise). This is what makes approvals arrive for
  desktop-started chats. Hermes sends to every joined device, and the first
  answer wins.

### 5.3 Chat transcript
- R9: Streaming assistant replies.
- R10: Markdown rendering with syntax-highlighted code blocks and a copy button.
- R11: **Thinking** shown as a collapsible block. A global toggle shows or hides
  thinking, and the setting is remembered.
- R12: **Tool calls** shown as compact rows (tool name and short summary),
  expandable to arguments and output. A global toggle shows or hides them.
- R13: Load older history when scrolling up, without shifting what is on screen.

### 5.4 Scroll behaviour (hard rules)
- S1: If the user is at the bottom (within a small threshold), new content keeps
  the view pinned to the bottom.
- S2: If the user is not at the bottom, **nothing** moves the view: not new
  messages, streaming, layout changes, the keyboard, or history loading.
- S3: A "jump to latest" button appears when not at the bottom, with a count of
  new messages.
- S4: Loading older messages above keeps the current first visible message in place.
- S5: Sending a message returns the view to the bottom.
- S6: Covered by automated browser tests (Playwright), including a long
  session and a streaming reply while scrolled up.

### 5.5 Composer and attachments
- R14: Multi-line text input; Enter adds a newline, a button sends.
- R15: Attach pictures from the camera or gallery, with a preview before sending.
  Downscale large photos on the device.
- R16: Stop/interrupt the running turn.

### 5.6 Interactive prompts (must be rock solid)
- R17: **Approval** cards show the command and description, plus every choice
  Hermes offers (once / session / always / deny).
- R18: **Sudo / password / secret** prompts use a masked input field. The
  value is never logged, stored or kept in the transcript.
- R19: **Clarify** questions from the agent get an answer UI.
- R20: Pending prompts stay visible until answered or cancelled by the server
  (`request.cancel`), and survive reconnects and app restarts.
- R21: When a prompt is waiting in a session that isn't on screen, the session
  list shows a badge and an in-app banner appears. Source: `session.active_list`
  reports `status: "waiting"` for any session with a pending prompt.
- R21a: **Prompts must load even if they were asked while the app was closed or
  in the background.** This is the main failure in hermes-relay: the prompt
  arrives while the phone is disconnected, the app never fetches it, and the
  chat looks stuck on "thinking." Required behaviour:
  - Every time the app returns to the foreground, reconnects, or opens a
    session, it re-joins the session (`session.activate` / `session.resume`)
    and renders every entry in the returned `open_requests`.
  - A session with status `waiting` but no visible prompt is treated as a bug
    state. The app re-joins automatically and never shows "thinking" for it.
  - Tested with a mock gateway: ask while disconnected, then reconnect, and the
    card must appear without user action.

### 5.7 Files from the agent
- R22: Files the agent sends appear as download chips, with name, size and type.
- R23: Download/save to the phone.
- R24: Preview Markdown in the app (rendered).
- R25: Preview HTML in a sandboxed frame with scripts disabled by default.
  Always offer download as well.
- R26: Images display inline.

## 6. Non-functional

- N1: Usable on a mid-range phone; first paint under 2 s on the tunnel.
- N2: Readable in both dark and light mode.
- N3: No analytics or third-party network calls; everything is served from the
  LLM server.
- N4: Secrets (passwords, sudo) never enter local storage or logs.
- N5: Small dependency footprint.
- N6: Tests: unit tests for `core`, Playwright tests for the scroll rules and
  prompt cards, run against a mock gateway.

## 7. Open questions

1. Hermes version: updated recently; confirm only if something misbehaves.

### Decided
- Background push alerts: deferred to the native phase. Prompts must still
  load reliably on return (R21a).
- Framework: Svelte 5 + Vite + TypeScript (small bundle, simple reactivity).
  Playwright for browser tests, Vitest for unit tests.

## 8. Milestones

1. **M0:** repo scaffold, mock gateway, CI with tests
2. **M1:** login, session list, open session (read-only transcript)
3. **M2:** send messages, streaming, the scroll rules (S1–S6)
4. **M3:** approvals, sudo/secret, clarify
5. **M4:** thinking and tool-call toggles, code highlighting
6. **M5:** image upload; file download and MD/HTML preview
7. **M6:** packaging as a Hermes dashboard plugin, install guide, home-screen shortcut
8. **Later:** tablet layout; Capacitor Android shell with push notifications

## 9. Status (v0.1.0)

Built and tested against the mock Hermes (`mock/server.mjs`); not yet tried
against a real Hermes.

| Area | Status |
|---|---|
| Login, connection, reconnect (R1–R4) | Done |
| Session list, search, live/waiting badges (R5, R6) | Done |
| New chat (R7) | Done. Rename and delete not yet |
| Join on open (R8) | Done |
| Transcript, Markdown, code, thinking and tool toggles (R9–R12) | Done |
| Older history paging (R13, S4) | Done (renders the latest 60 rows, loads more upward) |
| Scroll rules S1–S6 | Done, covered by Playwright tests |
| Composer, pictures, stop (R14–R16) | Done |
| Approval, clarify, sudo/secret prompts (R17–R20) | Done |
| Asks in other chats, asks made while away (R21, R21a) | Done, covered by tests |
| File chips, download, MD/HTML/image preview (R22–R26) | Done |
| Packaging as a Hermes dashboard plugin, install guide (M6) | Done |

Known gaps:
- Live reasoning only streams if Hermes' `show_reasoning` display setting is on;
  finished replies still show their stored reasoning.
- Chats waiting in other sessions are detected by polling every 10 s.
