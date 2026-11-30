#!/usr/bin/env bash
# Enlaza cada mods/<name>/ y layouts/<name>.json del repo dentro de ~/.config/herdr-app.
# Nunca pisa algo que no sea ya un symlink: avisa y lo salta.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
HOME_APP="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
link() {
  local src="$1" dst="$2"
  if [ -L "$dst" ]; then ln -sfn "$src" "$dst"
  elif [ -e "$dst" ]; then echo "skip (existe y no es symlink): $dst" >&2; return
  else ln -s "$src" "$dst"; fi
  echo "$dst -> $src"
}
for d in "$REPO"/mods/*/; do if [ -d "$d" ]; then link "${d%/}" "$HOME_APP/mods/$(basename "$d")"; fi; done
for f in "$REPO"/layouts/*.json; do if [ -f "$f" ]; then link "$f" "$HOME_APP/layouts/$(basename "$f")"; fi; done
# Archivos de primer nivel (solo los que existan en el repo).
for f in keys.json settings.json programs.json; do if [ -f "$REPO/$f" ]; then link "$REPO/$f" "$HOME_APP/$f"; fi; done
