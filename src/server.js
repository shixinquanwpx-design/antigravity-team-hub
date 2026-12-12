import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PRESET_WORKFLOWS } from './config/agents.js';
import {
  loadDotEnv,
  loadConfig,
  saveConfig,
  getSanitizedConfig,
  loadSessions,
  saveSessions,
  createSessionObject,
} from './core/storage.js';
import { runOrchestration } from './core/orchestrator.js';
import { invokeAgent, buildCliEnv, clearCliCache, ensureCodexOpenRouterConfig } from './core/providers.js';

loadDotEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const PORT = Number(process.env.PORT || 3456);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('无效的 JSON 请求体');
  }
}

function serveStatic(req, res, pathname) {
  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  } else {
    filePath = resolved;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = urlObj;
  const method = req.method;

  try {
    // Health check
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'antigravity-team-hub', time: new Date().toISOString() });
    }

    // Bootstrap payload: config (sanitized), workflows, sessions
    if (method === 'GET' && pathname === '/api/bootstrap') {
      const config = loadConfig();
      const sessions = loadSessions();
      return sendJson(res, 200, {
        ...getSanitizedConfig(config),
        workflows: PRESET_WORKFLOWS,
        sessions,
      });
    }

    // Update global settings (e.g., OpenRouter / aggregator gateway, maxAutoAgents, demo fallback)
    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readBody(req);
      const config = loadConfig();
      config.settings = {
        ...config.settings,
        aggregatorEnabled:
          typeof body.aggregatorEnabled === 'boolean' ? body.aggregatorEnabled : config.settings.aggregatorEnabled,
        aggregatorBaseUrl:
          typeof body.aggregatorBaseUrl === 'string' && body.aggregatorBaseUrl.trim()
            ? body.aggregatorBaseUrl.trim()
            : config.settings.aggregatorBaseUrl,
        defaultMode: body.defaultMode || config.settings.defaultMode,
        allowDemoFallback:
          typeof body.allowDemoFallback === 'boolean' ? body.allowDemoFallback : config.settings.allowDemoFallback,
        maxAutoAgents:
          typeof body.maxAutoAgents === 'number'
            ? Math.max(1, Math.min(5, body.maxAutoAgents))
            : config.settings.maxAutoAgents,
      };
      if (typeof body.aggregatorApiKey === 'string') {
        if (body.aggregatorApiKey === '__CLEAR__') {
          config.settings.aggregatorApiKey = '';
        } else if (body.aggregatorApiKey.trim()) {
          config.settings.aggregatorApiKey = body.aggregatorApiKey.trim();
        }
      }
      saveConfig(config);
      return sendJson(res, 200, getSanitizedConfig(config));
    }

    // Update an existing agent's config / API key
    const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
    if (method === 'PUT' && agentMatch) {
      const agentId = decodeURIComponent(agentMatch[1]);
      const body = await readBody(req);
      const config = loadConfig();
      const idx = config.agents.findIndex((a) => a.id === agentId);
      if (idx === -1) return sendJson(res, 404, { error: '未找到指定智能体' });

      const current = config.agents[idx];
      const updated = {
        ...current,
        name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : current.name,
        shortName: typeof body.shortName === 'string' && body.shortName.trim() ? body.shortName.trim() : current.shortName,
        role: typeof body.role === 'string' ? body.role.trim() : current.role,
        protocol: body.protocol || current.protocol,
        cliCommand: typeof body.cliCommand === 'string' ? body.cliCommand.trim() : current.cliCommand,
        cliArgs: Array.isArray(body.cliArgs) ? body.cliArgs : current.cliArgs,
        baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl.trim() : current.baseUrl,
        model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : current.model,
        aggregatorModel:
          typeof body.aggregatorModel === 'string' ? body.aggregatorModel.trim() : current.aggregatorModel,
        systemPrompt: typeof body.systemPrompt === 'string' ? body.systemPrompt : current.systemPrompt,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
      };

      if (typeof body.apiKey === 'string') {
        if (body.apiKey === '__CLEAR__') {
          updated.apiKey = '';
        } else if (body.apiKey.trim()) {
          updated.apiKey = body.apiKey.trim();
        }
      }

      config.agents[idx] = updated;
      saveConfig(config);
      return sendJson(res, 200, getSanitizedConfig(config));
    }

    // Add a custom agent to the team
    if (method === 'POST' && pathname === '/api/agents') {
      const body = await readBody(req);
      const name = (body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: '智能体名称不能为空' });

      const config = loadConfig();
      const slug =
        (body.id || name)
          .toLowerCase()
          .replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, '-')
          .replace(/^-+|-+$/g, '') || `agent-${Date.now()}`;

      if (config.agents.some((a) => a.id === slug)) {
        return sendJson(res, 409, { error: '已存在相同 ID 的智能体' });
      }

      const newAgent = {
        id: slug,
        name,
        shortName: (body.shortName || name).trim(),
        handles: [slug, (body.shortName || name).trim().toLowerCase()],
        role: (body.role || '自定义专家成员').trim(),
        group: body.group === 'global' ? 'global' : 'china',
        region: body.region || (body.group === 'global' ? '海外' : '中国大陆'),
        badge: (body.badge || '自定义').trim().slice(0, 4),
        avatar: (body.shortName || name).trim().slice(0, 2).toUpperCase(),
        accent: body.accent || '#475569',
        protocol: body.protocol || 'openai-compatible',
        baseUrl: (body.baseUrl || 'https://api.openai.com/v1').trim(),
        model: (body.model || 'gpt-4o-mini').trim(),
        aggregatorModel: (body.aggregatorModel || '').trim(),
        apiKey: (body.apiKey || '').trim(),
        enabled: true,
        capabilities: (body.capabilities || '通用问答, 定制任务')
          .split(/[,，、]/)
          .map((s) => s.trim())
          .filter(Boolean),
        keywords: (body.keywords || slug)
          .split(/[,，、]/)
          .map((s) => s.trim())
          .filter(Boolean),
        systemPrompt:
          (body.systemPrompt || '').trim() || `你是团队中的 ${name}，请结合自身专长为用户给出专业、简洁的答复。`,
      };

      config.agents.push(newAgent);
      saveConfig(config);
      return sendJson(res, 201, getSanitizedConfig(config));
    }

    // Test connection for a single agent
    const testMatch = pathname.match(/^\/api\/agents\/([^/]+)\/test$/);
    if (method === 'POST' && testMatch) {
      const agentId = decodeURIComponent(testMatch[1]);
      clearCliCache();
      const config = loadConfig();
      const agent = config.agents.find((a) => a.id === agentId);
      if (!agent) return sendJson(res, 404, { error: '未找到智能体' });

      try {
        const result = await invokeAgent({
          agent,
          settings: config.settings,
          prompt: '请用一句话报到并说明你最擅长的任务。',
        });
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: err.message });
      }
    }

    // One-click automatic local CLI installation (Claude Code CLI & Codex CLI)
    if (method === 'POST' && pathname === '/api/cli/install') {
      const prefixDir = path.join(os.homedir(), '.npm-global');
      fs.mkdirSync(prefixDir, { recursive: true });
      const installResult = await new Promise((resolve) => {
        const child = spawn(
          'npm',
          ['install', '--prefix', prefixDir, '-g', '@anthropic-ai/claude-code', '@openai/codex'],
          { env: buildCliEnv(), stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let log = '';
        child.stdout.on('data', (d) => (log += d.toString('utf8')));
        child.stderr.on('data', (d) => (log += d.toString('utf8')));
        child.on('error', (err) => resolve({ ok: false, error: err.message }));
        child.on('close', (code) =>
          code === 0 ? resolve({ ok: true, log }) : resolve({ ok: false, error: log.slice(-400) || `退出码 ${code}` })
        );
      });

      if (!installResult.ok) {
        return sendJson(res, 500, { error: `安装失败：${installResult.error}` });
      }

      clearCliCache();
      const config = loadConfig();
      if (
        config.settings?.aggregatorEnabled &&
        config.settings?.aggregatorApiKey &&
        (config.settings.aggregatorBaseUrl || '').includes('openrouter.ai')
      ) {
        ensureCodexOpenRouterConfig();
      }
      return sendJson(res, 200, { ok: true, ...getSanitizedConfig(config) });
    }

    // Sessions CRUD
    if (method === 'POST' && pathname === '/api/sessions') {
      const body = await readBody(req);
      const sessions = loadSessions();
      const created = createSessionObject((body.title || '').trim() || `协作频道 ${sessions.length + 1}`);
      sessions.unshift(created);
      saveSessions(sessions);
      return sendJson(res, 201, created);
    }

    const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (method === 'DELETE' && sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1]);
      let sessions = loadSessions().filter((s) => s.id !== id);
      if (sessions.length === 0) sessions = [createSessionObject('反重力核心工作群')];
      saveSessions(sessions);
      return sendJson(res, 200, { sessions });
    }

    // SSE Streaming Group Chat Orchestration
    if (method === 'POST' && pathname === '/api/chat/stream') {
      const body = await readBody(req);
      const prompt = (body.prompt || '').trim();
      const sessionId = body.sessionId;
      const mode = body.mode || 'auto';
      const targetAgentIds = Array.isArray(body.targetAgentIds) ? body.targetAgentIds : [];

      if (!prompt) return sendJson(res, 400, { error: '请输入任务内容' });

      const config = loadConfig();
      const sessions = loadSessions();
      let session = sessions.find((s) => s.id === sessionId);
      if (!session) {
        session = sessions[0] || createSessionObject('反重力核心工作群');
        if (!sessions.includes(session)) sessions.unshift(session);
      }

      // Append user message
      const now = new Date().toISOString();
      const userMsg = {
        id: crypto.randomUUID(),
        role: 'user',
        content: prompt,
        mode,
        targetAgentIds,
        createdAt: now,
      };
      session.messages.push(userMsg);
      if (session.messages.length <= 3 && session.title.startsWith('新协作频道')) {
        session.title = prompt.slice(0, 18) + (prompt.length > 18 ? '…' : '');
      }
      session.updatedAt = now;
      saveSessions(sessions);

      // Prepare SSE response
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });

      const sendEvent = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const history = session.messages
        .filter((m) => m.role === 'user' || m.role === 'agent')
        .slice(-8)
        .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }));

      const newStoredMessages = [];

      await runOrchestration({
        prompt,
        config,
        mode,
        targetAgentIds,
        history,
        onEvent: (event, data) => {
          sendEvent(event, data);
          const ts = new Date().toISOString();
          if (event === 'boss_plan') {
            newStoredMessages.push({
              id: crypto.randomUUID(),
              role: 'boss_plan',
              ...data,
              createdAt: ts,
            });
          } else if (event === 'agent_done') {
            newStoredMessages.push({
              id: crypto.randomUUID(),
              role: 'agent',
              ...data,
              createdAt: ts,
            });
          } else if (event === 'boss_summary') {
            newStoredMessages.push({
              id: crypto.randomUUID(),
              role: 'boss_summary',
              ...data,
              createdAt: ts,
            });
          }
        },
      });

      // Persist assistant responses
      const latestSessions = loadSessions();
      const targetSession = latestSessions.find((s) => s.id === session.id);
      if (targetSession) {
        targetSession.messages.push(...newStoredMessages);
        targetSession.updatedAt = new Date().toISOString();
        saveSessions(latestSessions);
      }

      res.end();
      return;
    }

    // Static frontend assets
    if (method === 'GET') {
      return serveStatic(req, res, pathname);
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    console.error('[Server Error]', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || '服务器内部错误' });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 反重力多智能体总控台 (Antigravity Team Hub) 已启动`);
  console.log(`   Web 工作台: http://localhost:${PORT}`);
  console.log(`   CLI 命令行: node bin/ag-team.js --help\n`);
});
