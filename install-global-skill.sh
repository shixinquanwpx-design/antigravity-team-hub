#!/usr/bin/env bash
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET_DIR="$HOME/.gemini/config/skills/antigravity-team-hub"
mkdir -p "$TARGET_DIR"
sed "s|node bin/ag-team.js|node \"$REPO_DIR/bin/ag-team.js\"|g" \
  "$REPO_DIR/.agents/skills/antigravity-team-hub/SKILL.md" > "$TARGET_DIR/SKILL.md"
echo "✅ 已将 antigravity-team-hub 注册为本机全局 Antigravity Skill：$TARGET_DIR/SKILL.md"
echo "   重启或新建反重力对话后，在任意窗口都可直接调度你的 15 位智能体团队！"
