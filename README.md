# Hermes Talaria

A small, reliable phone client for a single self-hosted
[Hermes agent](https://github.com/NousResearch/hermes-agent).

- Chat with your Hermes: streaming replies, Markdown, highlighted code with copy buttons
- **Approvals, questions and password prompts that always show up**, including in
  chats started on the desktop, and including asks made while the phone was asleep
- **A scroll position that never jumps**: it follows new text only when you are at
  the bottom
- Thinking and tool calls you can show or hide
- Send pictures; download files Hermes sends you; preview Markdown and HTML
- Full session list with search, plus "needs you" badges

It runs as a Hermes **dashboard plugin**, so it uses your normal Hermes login and
needs no extra server, proxy or certificates.

## Android app

`android/` holds a small Android app that opens the Hermes Webapp or Talaria full
screen like an installed app, and notifies you when Hermes needs an answer or
finishes a reply. See [android/README.md](android/README.md).

## Install (on the machine running Hermes)

Away from the server? See [docs/INSTALL_VIA_HERMES.md](docs/INSTALL_VIA_HERMES.md) for a prompt that has Hermes install it for you.

```bash
git clone https://github.com/Tickip/hermes-talaria
cd hermes-talaria
./install.sh
```

`install.sh` copies the prebuilt plugin from `release/talaria/` to
`~/.hermes/plugins/talaria` (or `$HERMES_HOME/plugins/talaria`) and runs
`hermes plugins enable talaria`.

If `hermes plugins enable` is not available, add it by hand to `~/.hermes/config.yaml`:

```yaml
plugins:
  enabled:
    - talaria
```

Then **restart the Hermes dashboard**.

## Open it on your phone

```
http://<server>:<dashboard-port>/dashboard-plugins/talaria/app/index.html
```

Use the same address and port you use for the Hermes dashboard (for example the
WireGuard IP). Sign in with your dashboard username and password. In Chrome, use
⋮ → **Add to Home screen** to get an app icon.

The dashboard also gets a **Talaria** tab that shows this link.

## Update

```bash
cd hermes-talaria && git pull && ./install.sh
```

Then reload the page on the phone.

## How it works

- Talaria is served by Hermes from the plugin folder, so it shares the dashboard's
  origin and login cookies. It talks to Hermes over the dashboard WebSocket
  (`/api/ws`, the same JSON-RPC gateway the Hermes TUI and Desktop use).
- Opening a chat **joins** it (`session.activate` / `session.resume`). Hermes then
  sends this phone every approval, clarify question and password prompt for that
  chat, the same as the desktop. The first device to answer wins.
- Every time the app comes back to the foreground or reconnects, it re-joins and
  shows any ask still waiting (`open_requests`). If Hermes reports a chat as
  waiting but no card is on screen, the app re-joins automatically.
- Files Hermes delivers (`MEDIA:/path` in a reply) are downloaded through the
  dashboard's file endpoints.
- Passwords typed into prompts go straight to Hermes and are never stored.

See [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) for the full requirements and
[docs/ROADMAP.md](docs/ROADMAP.md) for what is planned next.

## Develop

```bash
npm ci
npm run dev        # mock Hermes on :9119 + Vite on :5173
                   # open http://localhost:5173/dashboard-plugins/talaria/app/
npm run check      # type check
npm test           # unit tests
npm run build      # build + package release/talaria
npm run e2e        # browser tests against the mock (needs a build)
npm run mock       # serve the built app with the mock on :9119 (login hermes/hermes)
```

The mock Hermes (`mock/server.mjs`) scripts the agent: send `approve`, `clarify`,
`sudo`, `file` or `long` to exercise each feature.

Commit `release/` after `npm run build`; CI checks it is up to date.

## License

MIT, see [LICENSE](LICENSE). Bundled libraries are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
