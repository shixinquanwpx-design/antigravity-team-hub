/**
 * Unified LLM & Local CLI Agent Provider Adapter.
 * Supports:
 *  - cli (local binaries such as Claude Code CLI `claude`, OpenAI `codex`, etc.)
 *  - openai-compatible (OpenAI/Codex, DeepSeek, Doubao Ark, Kimi, Qwen, xAI Grok, GLM, MiniMax, Ollama, OpenRouter, One-API, WorkBuddy)
 *  - anthropic (native /v1/messages for Claude)
 *  - gemini (native generateContent for Google Gemini)
 *  - webhook (custom HTTP POST endpoint for WorkBuddy or local automation)
 *  - demo simulation (zero-key interactive fallback so the full team works immediately)
 */
import { spawn, spawnSync } from 'node:child_process';

function stripTrailingSlash(url) {
  return (url || '').replace(/\/+$/, '');
}

const cliAvailabilityCache = new Map();

export function isCliInstalled(command) {
  if (!command) return false;
  if (cliAvailabilityCache.has(command)) return cliAvailabilityCache.get(command);
  const checker = process.platform === 'win32' ? 'where' : 'which';
  const result = spawnSync(checker, [command], { stdio: 'ignore' });
  const installed = result.status === 0;
  cliAvailabilityCache.set(command, installed);
  return installed;
}

export function clearCliCache() {
  cliAvailabilityCache.clear();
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

function callLocalCli(conn, prompt) {
  return new Promise((resolve, reject) => {
    const args = conn.cliArgs.map((arg) => arg.replace(/\{\{prompt\}\}/g, prompt));
    const child = spawn(conn.cliCommand, args, {
      cwd: process.cwd(),
      env: process.env,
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
        reject(new Error(`本机 CLI (${conn.cliCommand}) 退出码 ${code}: ${output.slice(0, 300)}`));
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
    signal: AbortSignal.timeout(60000),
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
    signal: AbortSignal.timeout(60000),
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
    return `**${agent.name}（本机 CLI 代理）**\n\n收到任务「${shortTask}」。在你的本机安装 \`${conn.cliCommand}\` 后，反重力会直接通过子进程调用本机 CLI 读写仓库代码与执行命令。\n\n- **一键安装**：\`${conn.installHint || `安装 ${conn.cliCommand}`}\`\n- **当前环境**：未检测到 \`${conn.cliCommand}\` 命令，已自动降级为演示模式。\n\n> 💡 当你在自己电脑拉取本仓库并安装 \`${conn.cliCommand}\` 后，无需填任何 API Key，系统会自动识别为「本机 CLI 就绪」并真机执行！`;
  }

  const templates = {
    claude: `**架构与方案视角（Claude）**\n\n针对「${shortTask}」，建议采用「分层解耦 + 渐进演进」的设计思路：\n1. **核心边界**：先把输入路由、业务编排与模型调用三层解耦，避免后续替换模型或新增通道时牵一发而动全身。\n2. **质量与风控**：对关键输出建立结构化 Schema 校验与失败回退机制。\n3. **体验取舍**：首版聚焦 80% 高频场景，把交互延迟和信息密度做到极致。\n\n> 💡 当前为演示模式：在「配置中心」填入 Anthropic API Key 或开启 OpenRouter 聚合后，将切换为 Claude 真模型实时深度回复。`,

    codex: `**工程实现视角（Codex / GPT）**\n\n围绕「${shortTask}」，我已整理好可直接落地的工程路径：\n- **接口抽象**：统一封装 \`dispatch(agentId, prompt)\` 适配器，兼容 OpenAI / Anthropic / Gemini / 本机 CLI 协议。\n- **并发调度**：使用 \`Promise.allSettled\` 并行派发子任务，配合 SSE 流式回传，单点超时不阻塞整组输出。\n- **自动化脚本**：可同步生成 CLI 指令，方便后续接入本机定时任务或 CI/CD。\n\n> 💡 当前为演示模式：填入 OpenAI API Key 后，Codex 将为你输出完整可运行代码与精确 Debug 方案。`,

    deepseek: `**深度推理与成本优化视角（DeepSeek）**\n\n对「${shortTask}」做逻辑拆解与 ROI 评估：\n1. **瓶颈识别**：多智能体协作的主要损耗在于上下文膨胀与重复 Token 消耗，建议只把精简后的子任务上下文分发给下游专家。\n2. **模型路由策略**：日常分类与高频推理交给高性价比模型，复杂架构或长文精修再调用旗舰模型，整体成本可压缩 60%+。\n3. **边界校验**：建议补充超时熔断与重试退避策略。\n\n> 💡 当前为演示模式：填入 DeepSeek API Key 后即可启用真机深度推理。`,

    doubao: `**国内生态与实用落地视角（豆包 Doubao）**\n\n结合国内日常使用习惯来看「${shortTask}」：\n- **上手门槛**：尽量做到「打开就能聊、点名就能用」，减少复杂术语，把常用工作流做成一键按钮。\n- **国内网络友好**：把 DeepSeek、豆包、Kimi、千问办公、智谱 GLM 放在直连分组，国内环境无需额外折腾网络即可稳定响应。\n- **内容表达**：对外展示或团队同步时，建议用「结论先行 + 三点行动建议」的节奏，阅读体验最好。\n\n> 💡 当前为演示模式：填入火山引擎 Ark API Key 后即可真连豆包大模型。`,

    kimi: `**长文梳理与知识提炼视角（Kimi）**\n\n针对「${shortTask}」，我已按信息结构做初步归档：\n- **核心目标**：减少跨平台切换成本，把多智能体能力收拢到单一工作台。\n- **关键参考维度**：能力互补（本机 CLI + 海外强架构 + 国内强中文办公）、统一记忆沉淀、低门槛配置。\n- **后续资料建议**：如果你有 PDF、会议记录或长篇需求文档，随时粘贴进来由我统一提炼关键指标。\n\n> 💡 当前为演示模式：填入 Moonshot API Key 后即可开启 128K 超长文本真连分析。`,

    'qwen-office': `**办公交付物视角（千问办公 Qwen）**\n\n针对「${shortTask}」，已为你预置一套可直接拿去汇报/落地的办公骨架：\n- **一页纸摘要**：背景痛点 → 解决方案 → 阶段里程碑 → 预期提效指标。\n- **PPT 建议结构**：P1 痛点洞察 / P2 多智能体分工矩阵 / P3 核心工作流演示 / P4 落地排期。\n- **周报/邮件口径**：可直接提炼成 3 条量化进展与下周计划。\n\n> 💡 当前为演示模式：填入通义百炼 DashScope API Key 后，千问办公将直接生成完整办公文档与表格公式。`,

    gemini: `**多模态与全球视野研究视角（Gemini）**\n\n从全球多智能体协同趋势来看「${shortTask}」：\n1. **范式演进**：行业正从「单模型对话」转向「总控 Agent + 专精 Sub-Agents + 本机 CLI」的混合编排架构。\n2. **多模态协同**：后续可扩展图片、截图、文档附件上传，由我负责跨模态信息提取，再交给编码或办公专家继续加工。\n3. **全局整合**：适合将海外最新技术资料与国内实战场景交叉印证。\n\n> 💡 当前为演示模式：填入 Google Gemini API Key 后即可激活真连研究能力。`,

    grok: `**第一性原理与前沿洞察（Grok / xAI）**\n\n剥离表面需求，看「${shortTask}」的第一性原理：\n- 你真正缺的不是「更多聊天窗口」，而是一个**单一决策入口 + 并行执行矩阵**。\n- 不要让所有模型同时输出千篇一律的废话——强制每个 Agent 只在自己最锋利的象限发声，由反重力老大做最终拍板与去重。\n- 接通 Claude Code CLI 与 Codex CLI 后，团队就真正从「问答」跨入「本机接管执行」阶段。\n\n> 💡 当前为演示模式：填入 xAI API Key 后，Grok 将带来实时犀利的前沿推演。`,

    workbuddy: `**职场执行与行动清单（WorkBuddy）**\n\n把「${shortTask}」立刻拆解为可勾选的落地 Todo：\n- [ ] **Step 1**：从 GitHub 一键拉取本仓库到你的本机，运行 \`npm start\` 启动本地工作台。\n- [ ] **Step 2**：在「配置中心」填入 1–2 个 API Key（或安装本机 Claude Code / Codex CLI）。\n- [ ] **Step 3**：在反重力桌面应用左侧绑定本仓库为项目，以后点开即用。\n\n> 💡 当前为演示模式：配置 WorkBuddy API 或 Webhook 后，可进一步联动日程、待办与跨应用办公协同。`,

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
  if (conn.protocol === 'cli') {
    content = await callLocalCli(conn, fullUserPrompt);
  } else if (conn.protocol === 'anthropic') {
    content = await callAnthropic(conn, agent.systemPrompt, fullUserPrompt, history);
  } else if (conn.protocol === 'gemini') {
    content = await callGemini(conn, agent.systemPrompt, fullUserPrompt, history);
  } else if (conn.protocol === 'webhook') {
    content = await callWebhook(conn, agent.systemPrompt, fullUserPrompt);
  } else {
    content = await callOpenAICompatible(conn, agent.systemPrompt, fullUserPrompt, history);
  }

  return {
    content,
    mode: conn.mode,
    model: conn.model,
    latencyMs: Date.now() - start,
  };
}
