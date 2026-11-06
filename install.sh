#!/usr/bin/env bash
# Install Talaria into the Hermes on this machine.
#   ./install.sh            copy the plugin and enable it
# Run it on the machine where Hermes runs, from a checkout of this repo.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="$here/release/talaria"
home="${HERMES_HOME:-$HOME/.hermes}"
dest="$home/plugins/talaria"

if [ ! -f "$src/dashboard/app/index.html" ]; then
  echo "release/talaria is missing. Build it first: npm ci && npm run build" >&2
  exit 1
fi

mkdir -p "$home/plugins"
rm -rf "$dest"
cp -R "$src" "$dest"
echo "Copied Talaria to $dest"

if command -v hermes >/dev/null 2>&1; then
  hermes plugins enable talaria || echo "Could not enable automatically; see README (plugins.enabled)." >&2
else
  echo "The 'hermes' command is not on PATH. Add 'talaria' to plugins.enabled in $home/config.yaml." >&2
fi

echo
echo "Restart the Hermes dashboard, then open on your phone:"
echo "  http://<this-machine>:<dashboard-port>/dashboard-plugins/talaria/app/index.html"
