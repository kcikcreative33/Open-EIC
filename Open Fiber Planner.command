#!/bin/bash
# Double-click to start Open Fiber Planner, then open the editor.
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Open Fiber Planner needs Node.js 18 or newer: https://nodejs.org"; read -r; exit 1
fi
PORT="${PORT:-8640}"
( sleep 1; open "http://localhost:$PORT" ) &
PORT="$PORT" node server.js
