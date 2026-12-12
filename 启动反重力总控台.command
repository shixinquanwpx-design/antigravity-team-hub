#!/usr/bin/env bash
# 双击即可启动「反重力多智能体总控台」并以独立桌面窗口打开 (macOS)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-3456}"
URL="http://localhost:${PORT}"
LOG_FILE="$REPO_DIR/data/server.log"
PID_FILE="$REPO_DIR/data/server.pid"

export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display dialog "未检测到 Node.js，请先安装 Node.js 18+（https://nodejs.org 或运行 brew install node）后再启动。" buttons {"好"} default button 1 with title "反重力总控台"'
  exit 1
fi

mkdir -p "$REPO_DIR/data"

# 如果 3456 端口尚未启动，则在后台启动服务
if ! curl -sf "$URL/api/health" >/dev/null 2>&1; then
  cd "$REPO_DIR"
  nohup node "$REPO_DIR/src/server.js" >"$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  for _ in $(seq 1 25); do
    if curl -sf "$URL/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

# 优先用 Chrome / Edge 独立 App 窗口模式打开（无地址栏，体验像原生桌面软件）
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL"
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  open -na "Microsoft Edge" --args --app="$URL"
else
  open "$URL"
fi
