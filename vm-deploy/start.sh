#!/usr/bin/env bash
# Convenience launcher for the local wizard (macOS/Linux).
set -Eeuo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "$HERE/gui/server.py" "$@"
