/**
 * Unified LLM & Local CLI Agent Provider Adapter.
 * Supports:
 *  - cli (local binaries such as Claude Code CLI `claude`, OpenAI `codex`, auto-bridged with OpenRouter if configured!)
 *  - openai-compatible (OpenAI/Codex, DeepSeek, Doubao Ark, Kimi, Qwen, xAI Grok, GLM, MiniMax, Ollama, OpenRouter, One-API, WorkBuddy)
 *  - anthropic (native /v1/messages for Claude)
 *  - gemini (native generateContent for Google Gemini)
 *  - webhook (custom HTTP POST endpoint for WorkBuddy or local automation)
 *  - demo simulation (zero-key interactive fallback so the full team works immediately)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function stripTrailingSlash(url) {
  return (url || '').replace(/\/+$/, '');
}

/**
 * Build an enriched PATH & environment so macOS GUI apps (.app) and user-level
 * npm/native installs (~/.npm-global/bin, ~/.local/bin, Homebrew, NVM) are always found.
 */
export function buildCliEnv(extraEnv = {}) {
  const home = os.homedir();
  const extraPaths = [
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];

  // Discover latest NVM node bin if installed
  const nvmDir = path.join(home, '.nvm', 'versions', 'node');
  if (fs.existsSync(nvmDir)) {
    try {
      const versions = fs.readdirSync(nvmDir).sort();
      if (versions.length > 0) {
        extraPaths.push(path.join(nvmDir, versions[versions.length - 1], 'bin'));
      }
    } catch {
      // ignore
    }
  }

  const currentPath = process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin';
  const mergedPath = [...extraPaths, ...currentPath.split(path.delimiter)]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(path.delimiter);

  return {
    ...process.env,
    PATH: mergedPath,
    ...extraEnv,
  };
}

const cliAvailabilityCache = new Map();

export function isCliInstalled(command) {
  if (!command) return false;
  if (cliAvailabilityCache.get(command) === true) return true;
  const checker = process.platform === 'win32' ? 'where' : 'which';
  const result = spawnSync(checker, [command], {
    stdio: 'ignore',
    env: buildCliEnv(),
  });
  const installed = result.status === 0;
  if (installed) {
    cliAvailabilityCache.set(command, true);
  }
  return installed;
}

export function clearCliCache() {
  cliAvailabilityCache.clear();
}

/**
 * Ensure ~/.codex/config.toml has OpenRouter provider configured when user uses OpenRouter
 * and has not logged into a direct OpenAI/ChatGPT Codex account.
 */
export function ensureCodexOpenRouterConfig() {
  const home = os.homedir();
  const codexDir = path.join(home, '.codex');
  const authFile = path.join(codexDir, 'auth.json');
  const configFile = path.join(codexDir, 'config.toml');

  // Respect existing official ChatGPT login if present
  if (fs.existsSync(authFile)) return false;

  const marker = '# Managed by Antigravity Team Hub (OpenRouter Bridge)';
  if (fs.existsSync(configFile)) {
    const existing = fs.readFileSync(configFile, 'utf8');
    if (!existing.includes(marker)) {
      // Respect user's custom config.toml
      return existing.includes('openrouter');
    }
  }

  fs.mkdirSync(codexDir, { recursive: true });
  const toml = `${marker}
model_provider = "openrouter"
model = "openai/gpt-6.2-sol"

[model_providers.openrouter]
name = "openrouter"
base_url = "https://openrouter.ai/api/v1"

[model_providers.openrouter.auth]
command = "sh"
args = ["-c", "echo $OPENROUTER_API_KEY"]
`;
  fs.writeFileSync(configFile, toml, 'utf8');
  return true;
}

/**
 * Resolve effective connection credentials for an agent.
 */
export function resolveConnection(agent, settings) {
  if (agent.protocol === 'cli') {
    const installed = isCliInstalled(agent.cliCommand);
    if (installed) {
      return {
        mode: 'cli',
        protocol: 'cli',
        cliCommand: agent.cliCommand,
        cliArgs: Array.isArray(agent.cliArgs) ? agent.cliArgs : ['{{prompt}}'],
        model: agent.model || `${agent.cliCommand}-cli`,
      };
    }
    return { mode: 'demo', cliMissing: true, cliCommand: agent.cliCommand, installHint: agent.installHint };
  }

  // Local Ollama works without an API key if pointed at localhost
  if (agent.id === 'ollama' && agent.baseUrl && agent.baseUrl.includes('localhost:11434') && agent.apiKey === 'ollama') {
    return {
      mode: 'direct',
      protocol: 'openai-compatible',
      baseUrl: stripTrailingSlash(agent.baseUrl),
      apiKey: 'ollama',
      model: agent.model,
    };
  }

  if (agent.apiKey) {
    return {
      mode: 'direct',
      protocol: agent.protocol || 'openai-compatible',
      baseUrl: stripTrailingSlash(agent.baseUrl),
      apiKey: agent.apiKey,
      model: agent.model,
    };
  }

  if (settings?.aggregatorEnabled && settings?.aggregatorApiKey) {
    const model = agent.aggregatorModel || agent.model;
    return {
      mode: 'aggregator',
      protocol: 'openai-compatible',
      baseUrl: stripTrailingSlash(settings.aggregatorBaseUrl || 'https://openrouter.ai/api/v1'),
      apiKey: settings.aggregatorApiKey,
      model,
    };
  }

  return { mode: 'demo' };
}

function callLocalCli(conn, prompt, agent, settings) {
  return new Promise((resolve, reject) => {
    let rawArgs = [...conn.cliArgs];
    // Guarantee non-interactive git-repo bypass for codex exec
    if (conn.cliCommand === 'codex' && rawArgs[0] === 'exec' && !rawArgs.includes('--skip-git-repo-check')) {
      rawArgs.splice(1, 0, '--skip-git-repo-check');
    }
    const args = rawArgs.map((arg) => arg.replace(/\{\{prompt\}\}/g, prompt));

    const orKey =
      settings?.aggregatorEnabled &&
      settings?.aggregatorApiKey &&
      (settings.aggregatorBaseUrl || '').includes('openrouter.ai')
        ? settings.aggregatorApiKey
        : agent?.apiKey?.startsWith('sk-or-')
          ? agent.apiKey
          : '';

    const extraEnv = {};
    if (conn.cliCommand === 'claude') {
      if (agent?.apiKey && !agent.apiKey.startsWith('sk-or-')) {
        extraEnv.ANTHROPIC_API_KEY = agent.apiKey;
      } else if (orKey) {
        // Official OpenRouter Anthropic Skin bridge — zero separate Claude login needed!
        extraEnv.OPENROUTER_API_KEY = orKey;
        extraEnv.ANTHROPIC_BASE_URL = 'https://openrouter.ai/api';
        extraEnv.ANTHROPIC_AUTH_TOKEN = orKey;
        extraEnv.ANTHROPIC_API_KEY = '';
      }
    } else if (conn.cliCommand === 'codex') {
      if (agent?.apiKey && !agent.apiKey.startsWith('sk-or-')) {
        extraEnv.CODEX_API_KEY = agent.apiKey;
        extraEnv.OPENAI_API_KEY = agent.apiKey;
      } else if (orKey) {
        ensureCodexOpenRouterConfig();
        extraEnv.OPENROUTER_API_KEY = orKey;
      }
    }

    const child = spawn(conn.cliCommand, args, {
      cwd: process.cwd(),
      env: buildCliEnv(extraEnv),
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`本机 CLI (${conn.cliCommand}) 执行超时 (120s)`));
    }, 120000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`无法启动本机命令 ${conn.cliCommand}: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const output = stdout.trim() || stderr.trim();
      if (code === 0 && output) {
        resolve(output);
      } else {
        reject(new Error(`本机 CLI (${conn.cliCommand}) 退出码 ${code}: ${output.slice(0, 360)}`));
      }
    });
  });
}

async function callOpenAICompatible(conn, systemPrompt, userPrompt, history = []) {
  const url = `${conn.baseUrl}/chat/completions`;
  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  for (const item of history.slice(-6)) {
    messages.push({ role: item.role === 'user' ? 'user' : 'assistant', content: item.content });
  }
  messages.push({ role: 'user', content: userPrompt });

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${conn.apiKey}`,
  };
  if (conn.baseUrl.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://antigravity-team-hub.local';
    headers['X-Title'] = 'Antigravity Team Hub';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: conn.model,
      messages,
      temperature: 0.6,
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 260)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('模型返回内容为空');
  return content.trim();
}

async function callAnthropic(conn, systemPrompt, userPrompt, history = []) {
  const url = `${conn.baseUrl}/messages`;
  const messages = [];
  for (const item of history.slice(-6)) {
    messages.push({ role: item.role === 'user' ? 'user' : 'assistant', content: item.content });
  }
  messages.push({ role: 'user', content: userPrompt });

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': conn.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: conn.model,
      max_tokens: 2048,
      system: systemPrompt || undefined,
      messages,
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Anthropic HTTP ${res.status}: ${text.slice(0, 260)}`);
  }
  const data = await res.json();
  const textParts = (data?.content || []).filter((c) => c.type === 'text').map((c) => c.text);
  if (textParts.length === 0) throw new Error('Claude 返回内容为空');
  return textParts.join('\n').trim();
}

async function callGemini(conn, systemPrompt, userPrompt, history = []) {
  const url = `${conn.baseUrl}/models/${encodeURIComponent(conn.model)}:generateContent?key=${encodeURIComponent(conn.apiKey)}`;
  const contents = [];
  for (const item of history.slice(-6)) {
    contents.push({
      role: item.role === 'user' ? 'user' : 'model',
      parts: [{ text: item.content }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: userPrompt }] });

  const body = { contents };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Gemini HTTP ${res.status}: ${text.slice(0, 260)}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('');
  if (!text) throw new Error('Gemini 返回内容为空');
  return text.trim();
}

async function callWebhook(conn, systemPrompt, userPrompt) {
  const headers = { 'Content-Type': 'application/json' };
  if (conn.apiKey) headers.Authorization = `Bearer ${conn.apiKey}`;
  const res = await fetch(conn.baseUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ systemPrompt, prompt: userPrompt, model: conn.model }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Webhook HTTP ${res.status}: ${text.slice(0, 260)}`);
  }
  const data = await res.json().catch(() => ({}));
  return (data.reply || data.content || data.text || JSON.stringify(data)).trim();
}

/**
 * Rich role-authentic Demo response when no API key / local CLI is installed yet.
 */
function buildDemoResponse(agent, task, subtask, conn) {
  const focus = task || subtask;
  const shortTask = focus.length > 68 ? `${focus.slice(0, 68)}…` : focus;

  if (conn?.cliMissing) {
    return `**${agent.name}（本机 CLI 代理）**\n\n收到任务「${shortTask}」。当前本机尚未安装 \`${conn.cliCommand}\` 命令，可点击左侧「⚡ 一键安装本机 CLI」按钮自动完成安装，并直接复用你的 OpenRouter 密钥免登录激活！`;
  }

  const templates = {
    claude: `**架构与方案视角（Claude）**\n\n针对「${shortTask}」，建议采用「分层解耦 + 渐进演进」的设计思路：\n1. **核心边界**：先把输入路由、业务编排与模型调用三层解耦，避免后续替换模型或新增通道时牵一发而动全身。\n2. **质量与风控**：对关键输出建立结构化 Schema 校验与失败回退机制。\n3. **体验取舍**：首版聚焦 80% 高频场景，把交互延迟和信息密度做到极致。\n\n> 💡 当前为演示模式：在「配置中心」填入 Anthropic API Key 或开启 OpenRouter 聚合后，将切换为 Claude 真模型实时深度回复。`,
    codex: `**工程实现视角（Codex / GPT）**\n\n围绕「${shortTask}」，我已整理好可直接落地的工程路径：\n- **接口抽象**：统一封装 \`dispatch(agentId, prompt)\` 适配器，兼容 OpenAI / Anthropic / Gemini / 本机 CLI 协议。\n- **并发调度**：使用 \`Promise.allSettled\` 并行派发子任务，配合 SSE 流式回传，单点超时不阻塞整组输出。\n\n> 💡 当前为演示模式：填入 OpenAI API Key 后，Codex 将为你输出完整可运行代码与精确 Debug 方案。`,
    deepseek: `**深度推理与成本优化视角（DeepSeek）**\n\n对「${shortTask}」做逻辑拆解与 ROI 评估：\n1. **瓶颈识别**：多智能体协作的主要损耗在于上下文膨胀与重复 Token 消耗，建议只把精简后的子任务上下文分发给下游专家。\n2. **模型路由策略**：日常分类与高频推理交给高性价比模型，复杂架构或长文精修再调用旗舰模型。\n\n> 💡 当前为演示模式：填入 DeepSeek API Key 后即可启用真机深度推理。`,
    doubao: `**国内生态与实用落地视角（豆包 Doubao）**\n\n结合国内日常使用习惯来看「${shortTask}」：\n- **上手门槛**：尽量做到「打开就能聊、点名就能用」，减少复杂术语。\n- **国内网络友好**：填入火山引擎 Ark API Key 后即可真连豆包大模型。`,
    ollama: `**本机隐私离线推理（Ollama）**\n\n针对「${shortTask}」，涉及公司内部数据、合同或私有代码时，可以指定由我在你本机离线完成推理，零 API 费用且数据完全不出本地。\n\n> 💡 启动本机 \`ollama serve\` 并在配置中心把 API Key 填为 \`ollama\` 即可真连本机模型。`,
  };

  return (
    templates[agent.id] ||
    `**${agent.name}（${agent.role}）**\n\n已收到关于「${shortTask}」的分派任务。结合我的专长（${(agent.capabilities || []).join('、')}），建议先明确输入输出规范与验收标准，再分阶段推进执行。\n\n> 💡 当前为演示模式：在「配置中心」填入对应 API Key 即可切换真连模式。`
  );
}

/**
 * Invoke a single agent (Local CLI, Real API, or Demo fallback).
 */
export async function invokeAgent({ agent, settings, prompt, subtask, history = [] }) {
  const start = Date.now();
  const conn = resolveConnection(agent, settings);

  if (conn.mode === 'demo') {
    if (settings?.allowDemoFallback === false) {
      throw new Error(
        conn.cliMissing
          ? `本机未安装 ${conn.cliCommand} CLI（安装命令：${conn.installHint}）`
          : `${agent.shortName} 未配置 API Key，且已关闭演示模式`
      );
    }
    await new Promise((r) => setTimeout(r, 240 + Math.floor(Math.random() * 280)));
    return {
      content: buildDemoResponse(agent, prompt, subtask, conn),
      mode: 'demo',
      model: conn.cliMissing ? `${agent.cliCommand} (未安装)` : `${agent.model} (演示)`,
      latencyMs: Date.now() - start,
    };
  }

  const fullUserPrompt = subtask
    ? `【来自总控老大反重力的分派任务】\n子任务要求：${subtask}\n\n【用户原始请求】\n${prompt}`
    : prompt;

  let content;
  let usedModel = conn.model;
  if (conn.protocol === 'cli') {
    content = await callLocalCli(conn, fullUserPrompt, agent, settings);
  } else if (conn.protocol === 'anthropic') {
    content = await callAnthropic(conn, agent.systemPrompt, fullUserPrompt, history);
  } else if (conn.protocol === 'gemini') {
    content = await callGemini(conn, agent.systemPrompt, fullUserPrompt, history);
  } else if (conn.protocol === 'webhook') {
    content = await callWebhook(conn, agent.systemPrompt, fullUserPrompt);
  } else {
    try {
      content = await callOpenAICompatible(conn, agent.systemPrompt, fullUserPrompt, history);
    } catch (err) {
      // Automatic fallback for OpenRouter aggregator if a provider times out or is temporarily unavailable
      const fallbackModel = 'deepseek/deepseek-v4.1-flash';
      if (conn.mode === 'aggregator' && conn.model !== fallbackModel) {
        const fallbackConn = { ...conn, model: fallbackModel };
        content = await callOpenAICompatible(fallbackConn, agent.systemPrompt, fullUserPrompt, history);
        usedModel = `${fallbackModel} (自动容灾切换)`;
      } else {
        throw err;
      }
    }
  }

  return {
    content,
    mode: conn.mode,
    model: usedModel,
    latencyMs: Date.now() - start,
  };
}
