import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DEFAULT_AGENTS } from '../config/agents.js';
import { resolveConnection } from './providers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const ENV_FILE = path.resolve(__dirname, '../../.env');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/**
 * Lightweight .env loader (no external dependency needed).
 */
export function loadDotEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  const content = fs.readFileSync(ENV_FILE, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function defaultConfig() {
  return {
    settings: {
      aggregatorEnabled: Boolean(process.env.AGGREGATOR_API_KEY),
      aggregatorBaseUrl: process.env.AGGREGATOR_BASE_URL || 'https://openrouter.ai/api/v1',
      aggregatorApiKey: process.env.AGGREGATOR_API_KEY || '',
      defaultMode: 'auto', // 'auto' | 'mention' | 'all'
      allowDemoFallback: true,
      maxAutoAgents: 3,
    },
    agents: DEFAULT_AGENTS.map((a) => ({
      ...a,
      apiKey: (a.envKey && process.env[a.envKey]) || a.apiKey || '',
      baseUrl:
        a.id === 'workbuddy' && process.env.WORKBUDDY_BASE_URL
          ? process.env.WORKBUDDY_BASE_URL
          : a.baseUrl,
    })),
  };
}

export function loadConfig() {
  ensureDataDir();
  if (!fs.existsSync(CONFIG_FILE)) {
    const initial = defaultConfig();
    saveConfig(initial);
    return initial;
  }
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const defaults = defaultConfig();
    // Merge any newly introduced default agents without clobbering user edits
    const savedMap = new Map((saved.agents || []).map((a) => [a.id, a]));
    const mergedAgents = [];
    const RETIRED_OPENROUTER_SLUGS = new Set([
      'google/gemini-2.5-pro',
      'anthropic/claude-sonnet-4',
      'openai/gpt-4.1',
      'x-ai/grok-3',
      'deepseek/deepseek-r1',
      'moonshotai/kimi-k2',
      'qwen/qwen-max',
      'z-ai/glm-4.5',
      'minimax/minimax-01',
      'minimax/minimax-m4',
      'bytedance-seed/seed-2-1-turbo',
    ]);
    let migrated = false;
    for (const def of defaults.agents) {
      if (savedMap.has(def.id)) {
        const existing = savedMap.get(def.id);
        const nextAggModel =
          !existing.aggregatorModel || RETIRED_OPENROUTER_SLUGS.has(existing.aggregatorModel)
            ? def.aggregatorModel
            : existing.aggregatorModel;
        const nextModel =
          RETIRED_OPENROUTER_SLUGS.has(existing.model) ? def.model : existing.model;
        if (nextAggModel !== existing.aggregatorModel || nextModel !== existing.model) {
          migrated = true;
        }
        mergedAgents.push({
          ...def,
          ...existing,
          model: nextModel,
          aggregatorModel: nextAggModel,
          apiKey: existing.apiKey || (def.envKey && process.env[def.envKey]) || '',
        });
        savedMap.delete(def.id);
      } else {
        mergedAgents.push(def);
      }
    }
    // Keep custom user-added agents
    for (const custom of savedMap.values()) {
      mergedAgents.push(custom);
    }
    const mergedConfig = {
      settings: { ...defaults.settings, ...(saved.settings || {}) },
      agents: mergedAgents,
    };
    if (migrated) saveConfig(mergedConfig);
    return mergedConfig;
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(config) {
  ensureDataDir();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
}

export function maskSecret(secret) {
  if (!secret || secret.length < 8) return secret ? '••••' : '';
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

export function getSanitizedConfig(config) {
  return {
    settings: {
      ...config.settings,
      aggregatorApiKey: undefined,
      hasAggregatorKey: Boolean(config.settings.aggregatorApiKey),
      aggregatorKeyMasked: maskSecret(config.settings.aggregatorApiKey),
    },
    agents: config.agents.map((a) => {
      const conn = resolveConnection(a, config.settings);
      return {
        ...a,
        apiKey: undefined,
        hasApiKey: Boolean(a.apiKey),
        apiKeyMasked: maskSecret(a.apiKey),
        connectionMode: conn.mode,
        cliMissing: Boolean(conn.cliMissing),
      };
    }),
  };
}

export function loadSessions() {
  ensureDataDir();
  if (!fs.existsSync(SESSIONS_FILE)) {
    const starter = [createSessionObject('反重力核心工作群')];
    saveSessions(starter);
    return starter;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // fallback below
  }
  const starter = [createSessionObject('反重力核心工作群')];
  saveSessions(starter);
  return starter;
}

export function saveSessions(sessions) {
  ensureDataDir();
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2), 'utf8');
}

export function createSessionObject(title = '新协作频道') {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title,
    createdAt: now,
    updatedAt: now,
    messages: [
      {
        id: crypto.randomUUID(),
        role: 'boss_welcome',
        agentId: 'antigravity',
        agentName: '反重力 Antigravity',
        content:
          '欢迎来到「反重力多智能体总控台」。我是总控老大 Antigravity，已为你集结海外与国内 9 位王牌专家（Claude、Codex、DeepSeek、豆包、Kimi、千问办公、Gemini、Grok、WorkBuddy）。\n\n直接把任务发给我，我会自动拆解并指派最合适的成员协同完成；你也可以输入 `@Claude`、`@DeepSeek`、`@豆包` 等定向点名，或点击左侧「配置中心」随时填入 API Key 切换真连模式。',
        mode: 'system',
        createdAt: now,
      },
    ],
  };
}
