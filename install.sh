#!/bin/sh
set -eu
cd "$(dirname "$0")"
command -v dsh >/dev/null
command -v codex >/dev/null
node -e 'if (+process.versions.node.split(".")[0]<20) process.exit(1)'
umask 077
base="${DSH_HOME:-$HOME/.dsh}/local-plugins"
mkdir -p "$base"
dest=$(mktemp -d "$base/agentrelay.XXXXXXXX")
cp host.js tools.js socket.js mcp.js cli.js package.json agentrelay.yml LICENSE "$dest/"
dsh plugin --profile desktop add "$dest"
codex mcp add agentrelay -- "$(command -v node)" "$dest/mcp.js"
printf 'Installed snapshot in %s\n' "$dest"
