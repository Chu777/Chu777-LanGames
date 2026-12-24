#!/usr/bin/env bash
# Detects the LAN IP (macOS / Linux) and starts the LAN Game Lobby server.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${LOBBY_PORT:-8776}"

detect_lan_ip() {
  local ip=""
  case "$(uname -s)" in
    Darwin)
      for iface in en0 en1 en2 en3; do
        ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
        if [ -n "$ip" ]; then break; fi
      done
      ;;
    Linux)
      ip="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^(10[.]|192[.]168[.]|172[.](1[6-9]|2[0-9]|3[01])[.])' | head -n 1 || true)"
      if [ -z "$ip" ] && command -v ip >/dev/null 2>&1; then
        ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit } }' || true)"
      fi
      ;;
  esac
  if [ -z "$ip" ]; then ip="127.0.0.1"; fi
  echo "$ip"
}

LAN_IP="$(detect_lan_ip)"
PY="${PYTHON:-python3}"

if ! command -v "$PY" >/dev/null 2>&1; then
  echo "error: $PY not found. Install Python 3.12+." >&2
  exit 1
fi

echo "-----------------------------------------------"
echo " LAN Game Lobby"
echo " Local:   http://127.0.0.1:${PORT}"
echo " Network: http://${LAN_IP}:${PORT}"
echo " Share the Network URL with devices on your LAN."
echo "-----------------------------------------------"

exec env LOBBY_PORT="$PORT" LOBBY_HOST="0.0.0.0" "$PY" server.py
