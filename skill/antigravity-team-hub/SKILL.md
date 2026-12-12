---
name: antigravity-team-hub
description: Dispatch tasks from Antigravity to the multi-agent specialist team (Claude, Codex, DeepSeek, Doubao, Kimi, Qwen Office, Gemini, Grok/xAI, WorkBuddy) via the local ag-team CLI or start the visual group-chat workbench.
---
# Antigravity Team Hub Skill

Use this skill when the user wants Antigravity (as the Chief Orchestrator) to consult, delegate to, or run multi-agent workflows across Claude, Codex, DeepSeek, 豆包 (Doubao), Kimi, 千问办公 (Qwen Office), Gemini, Grok (xAI), and WorkBuddy.

## Project Location

`/home/antigravity/antigravity-hub`

## Common Commands

1. **List team members and connection status**
   ```bash
   node /home/antigravity/antigravity-hub/bin/ag-team.js agents
   ```

2. **Auto-orchestrate a task (Antigravity picks the best 1–3 specialists)**
   ```bash
   node /home/antigravity/antigravity-hub/bin/ag-team.js ask "你的任务描述"
   ```

3. **Dispatch directly to specific specialists**
   ```bash
   node /home/antigravity/antigravity-hub/bin/ag-team.js ask --agents claude,deepseek,doubao "你的任务描述"
   ```

4. **Run a preset multi-agent workflow**
   ```bash
   node /home/antigravity/antigravity-hub/bin/ag-team.js workflow fullstack-build "你的项目需求"
   node /home/antigravity/antigravity-hub/bin/ag-team.js workflow china-office-pack "你的汇报主题"
   node /home/antigravity/antigravity-hub/bin/ag-team.js workflow tech-radar "前沿方向"
   ```

5. **Configure API keys via CLI**
   ```bash
   node /home/antigravity/antigravity-hub/bin/ag-team.js config set deepseek --key "<KEY>"
   node /home/antigravity/antigravity-hub/bin/ag-team.js config aggregator --key "<OPENROUTER_OR_ONEAPI_KEY>" --url "https://openrouter.ai/api/v1"
   ```

6. **Start the Web Group-Chat Workbench**
   ```bash
   node /home/antigravity/antigravity-hub/src/server.js
   ```
   Opens on `http://localhost:3456` by default.
