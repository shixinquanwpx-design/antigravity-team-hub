---
name: antigravity-team-hub
description: Dispatch tasks from Antigravity to the 15-agent specialist team (Claude Code CLI, Codex CLI, Ollama, Claude, Codex, DeepSeek, Doubao, Kimi, Qwen Office, Gemini, Grok/xAI, WorkBuddy, Zhipu GLM, MiniMax) via ag-team CLI or start the local web workbench.
---
# Antigravity Team Hub Skill

When the user asks to delegate to, consult, or orchestrate the multi-agent team, run `node bin/ag-team.js` inside the `antigravity-team-hub` repository:

- List roster & live status (including auto-detected local CLIs):
  `node bin/ag-team.js agents`
- Auto-orchestrate with Antigravity Boss:
  `node bin/ag-team.js ask "任务描述"`
- Call specific agents (including local Claude Code CLI / Codex CLI):
  `node bin/ag-team.js ask --agents claude-cli,codex-cli,deepseek "任务描述"`
- Run a preset multi-agent workflow:
  `node bin/ag-team.js workflow local-code-ship "任务描述"`
  `node bin/ag-team.js workflow fullstack-build "任务描述"`
  `node bin/ag-team.js workflow china-office-pack "任务描述"`
  `node bin/ag-team.js workflow tech-radar "任务描述"`
- Start the local group-chat web workbench (`http://localhost:3456`):
  `npm start`
