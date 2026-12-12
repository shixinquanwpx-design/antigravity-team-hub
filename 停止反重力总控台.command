#!/usr/bin/env bash
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
PID_FILE="$REPO_DIR/data/server.pid"

if [ -f "$PID_FILE" ]; then
  PID="$(cat "$PID_FILE")"
  if kill -0 "$PID" 2>/dev/null; then
    kill "$PID"
    echo "✅ 已停止反重力总控台后台服务 (PID: $PID)"
  else
    echo "ℹ️ 后台服务未在运行。"
  fi
  rm -f "$PID_FILE"
else
  echo "ℹ️ 未找到运行中的服务记录。"
fi
