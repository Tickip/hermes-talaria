# Install Talaria by asking Hermes

Use this when you are away from the server: paste the prompt below into a Hermes
chat and Hermes installs the plugin on its own machine.

The repository must be reachable from the server. If it is private, either make it
public or make sure the server already has GitHub access (for example `gh auth login`).

## Prompt to paste into Hermes

> Install the Talaria dashboard plugin on this machine:
> 1. `git clone https://github.com/Tickip/hermes-talaria ~/hermes-talaria` (if it already exists, run `git -C ~/hermes-talaria pull` instead). If that fails because the repo is private, stop and tell me.
> 2. Copy `~/hermes-talaria/release/talaria` to `~/.hermes/plugins/talaria`, replacing any existing copy.
> 3. Find which profile the running web dashboard (port 9119) was started with, and enable the plugin for that profile: `hermes plugins enable talaria` (add `-p <profile>` if it is not the default). If that command doesn't work, add `talaria` to `plugins.enabled` in that profile's `config.yaml`.
> 4. Check it's served: `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:9119/dashboard-plugins/talaria/app/index.html` should print 200.
> 5. Only if it doesn't print 200: restart the dashboard the way it's normally run on this machine (systemd, tmux, etc.). Do the restart as the very last step, delayed by a few seconds so your reply reaches me first. Then re-check step 4.
> 6. Tell me the result and whether you had to restart anything.

## Then, on your phone

Open `http://<server-ip>:9119/dashboard-plugins/talaria/app/index.html` and sign in
with your dashboard login.

If the page says "Plugin not found", the plugin is enabled in a different profile
from the one the dashboard was started with (see step 3).

## Updating later

Paste the same prompt again: step 1 pulls the latest version and step 2 replaces
the installed copy.

## If a Hermes update breaks Talaria

Newer Hermes runs dashboard chats through its session gateway (`dashboard.sessions: gateway`,
the default since late 2026). Talaria 0.22.0 and later speak that. If a later Hermes change
breaks chats again before Talaria catches up, you can switch Hermes back to the older dashboard
socket. Add this to `~/.hermes/config.yaml`, then restart the dashboard:

```yaml
dashboard:
  sessions: legacy
```

Remove it again once Talaria is updated.
