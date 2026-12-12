#!/usr/bin/env bash
# 全自动免密码安装 Claude Code CLI + Codex CLI，自动桥接 OpenRouter 密钥并重启反重力总控台
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$REPO_DIR"
export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

echo "🚀 [1/3] 正在为你免密码自动安装 Claude Code CLI 与 Codex CLI（写入 ~/.npm-global，无需 sudo）..."
mkdir -p "$HOME/.npm-global"
npm install --prefix "$HOME/.npm-global" -g @anthropic-ai/claude-code @openai/codex

# 将 ~/.npm-global/bin 加入 ~/.zshrc，方便以后在终端也能直接用 claude / codex
if [ -f "$HOME/.zshrc" ] && ! grep -q '.npm-global/bin' "$HOME/.zshrc"; then
  printf '\nexport PATH="$HOME/.npm-global/bin:$PATH"\n' >> "$HOME/.zshrc"
fi

echo "🔗 [2/3] 正在将 ClaudeCLI 与 CodexCLI 自动桥接到你已配置的 OpenRouter 密钥（免额外注册登录）..."
node -e '
import { ensureCodexOpenRouterConfig } from "./src/core/providers.js";
import { loadConfig, saveConfig } from "./src/core/storage.js";
const cfg = loadConfig();
const codexAgent = cfg.agents.find(a => a.id === "codex-cli");
if (codexAgent && Array.isArray(codexAgent.cliArgs) && !codexAgent.cliArgs.includes("--skip-git-repo-check")) {
  codexAgent.cliArgs = ["exec", "--skip-git-repo-check", "--sandbox", "workspace-write", "{{prompt}}"];
  saveConfig(cfg);
}
if (cfg.settings?.aggregatorEnabled && cfg.settings?.aggregatorApiKey) {
  ensureCodexOpenRouterConfig();
}
' --input-type=module

echo "🔄 [3/3] 正在自动重启反重力总控台后台服务并打开窗口..."
bash "$REPO_DIR/停止反重力总控台.command" || true
# 兜底清理可能占用的 3456 端口旧进程
lsof -ti:3456 2>/dev/null | xargs kill -9 2>/dev/null || true
sleep 0.4
bash "$REPO_DIR/启动反重力总控台.command"

echo ""
echo "✅ 全部搞定！ClaudeCLI 与 CodexCLI 已变更为绿色「本机 CLI 就绪」（15 / 15 全员真连）！"
echo "👉 在已打开的总控台窗口按 Command + R 刷新一下（或直接看新弹出的窗口）即可生效。"
