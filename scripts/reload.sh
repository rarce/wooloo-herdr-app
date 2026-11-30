#!/usr/bin/env bash
# La app no detecta ediciones dentro de un destino enlazado; tocar el symlink sí la recarga.
# Uso: scripts/reload.sh            (una vez)
#      scripts/reload.sh --watch    (recarga sola al guardar; requiere fswatch)
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
HOME_APP="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
reload() {
  find "$HOME_APP" "$HOME_APP/mods" "$HOME_APP/layouts" -maxdepth 1 -type l -lname "$REPO/*" -exec touch -h {} +
  herdr-app status | python3 -c 'import json,sys; e=json.load(sys.stdin)["errors"]; print("ok" if not e else e)'
}
if [ "${1:-}" = "--watch" ]; then
  command -v fswatch >/dev/null || { echo "instala fswatch: brew install fswatch" >&2; exit 1; }
  reload
  fswatch -o -e '\.git/' "$REPO/mods" "$REPO/layouts" "$REPO"/*.json | while read -r _; do reload; done
else
  reload
fi
