import { invokeAgent, resolveConnection } from './providers.js';

/**
 * Extract explicit @mentions from user message.
 */
export function parseMentions(text, agents) {
  const mentioned = [];
  const lower = text.toLowerCase();
  const tokenRegex = /@([\w\u4e00-\u9fa5-]+)/gi;
  let match;
  const rawTokens = [];
  while ((match = tokenRegex.exec(text)) !== null) {
    rawTokens.push(match[1].toLowerCase());
  }

  if (rawTokens.includes('all') || rawTokens.includes('全体') || rawTokens.includes('大家')) {
    return agents.filter((a) => a.enabled && a.id !== 'antigravity');
  }

  for (const token of rawTokens) {
    const found = agents.find(
      (a) =>
        a.enabled &&
        (a.id.toLowerCase() === token ||
          a.shortName.toLowerCase() === token ||
          (a.handles || []).some((h) => h.toLowerCase() === token))
    );
    if (found && !mentioned.some((m) => m.id === found.id)) {
      mentioned.push(found);
    }
  }

  // Also check direct mention without @ when user explicitly asks e.g. "让Claude和DeepSeek..."
  if (mentioned.length === 0 && rawTokens.length === 0) {
    for (const a of agents) {
      if (!a.enabled || a.id === 'antigravity') continue;
      if (lower.includes(`@${a.id}`) || lower.includes(`@${a.shortName.toLowerCase()}`)) {
        mentioned.push(a);
      }
    }
  }

  return mentioned;
}

/**
 * Smart deterministic router used by Antigravity Boss when running locally
 * (or as instant fallback if Antigravity LLM key is not configured).
 */
function heuristicRoute(prompt, specialists, maxAgents = 3) {
  const lower = prompt.toLowerCase();
  const scored = specialists.map((agent) => {
    let score = 0;
    const matchedKeywords = [];
    for (const kw of agent.keywords || []) {
      if (lower.includes(kw.toLowerCase())) {
        score += 3;
        matchedKeywords.push(kw);
      }
    }
    // Check explicit name mention inside natural Chinese text
    for (const h of agent.handles || []) {
      if (h.length >= 2 && lower.includes(h.toLowerCase())) {
        score += 8;
        matchedKeywords.push(h);
      }
    }
    return { agent, score, matchedKeywords };
  });

  scored.sort((a, b) => b.score - a.score);
  const picked = scored.filter((s) => s.score > 0).slice(0, maxAgents);

  // If no strong keyword hit, pick a balanced cross-functional trio
  if (picked.length === 0) {
    const fallbackIds = ['claude', 'deepseek', 'doubao'];
    const defaults = fallbackIds
      .map((id) => specialists.find((a) => a.id === id))
      .filter(Boolean)
      .slice(0, maxAgents);
    return defaults.map((agent) => ({
      agent,
      reason: `作为${agent.role}提供核心视角`,
      subtask: `请从「${agent.role}」的专业角度，针对用户需求给出精炼可执行的建议。`,
    }));
  }

  return picked.map(({ agent, matchedKeywords }) => ({
    agent,
    reason:
      matchedKeywords.length > 0
        ? `命中专长关键词（${[...new Set(matchedKeywords)].slice(0, 3).join('、')}）`
        : `擅长${agent.capabilities.slice(0, 2).join('、')}`,
    subtask: `请发挥你「${agent.role}」的优势，重点负责与「${agent.capabilities.slice(0, 3).join('、')}」相关的部分。`,
  }));
}

/**
 * Let Antigravity Boss create an orchestration plan (uses real LLM if configured, else smart heuristic).
 */
async function createBossPlan({ boss, specialists, prompt, mode, explicitAgents, settings }) {
  if (explicitAgents && explicitAgents.length > 0) {
    return {
      strategy: '定向点名派单',
      analysis: `收到指令，已按你的指定直接调度 ${explicitAgents.map((a) => a.shortName).join('、')} 并行响应。`,
      assignments: explicitAgents.map((agent) => ({
        agent,
        reason: '用户定向 @ 点名调用',
        subtask: `用户直接点名你参与处理，请结合你的核心专长（${agent.capabilities.slice(0, 3).join('、')}）高质量回复。`,
      })),
    };
  }

  if (mode === 'all') {
    const active = specialists.filter((a) => a.enabled);
    return {
      strategy: '全员头脑风暴模式',
      analysis: `已启动全员协同，让团队全部 ${active.length} 位海内外专家并行给出各自维度的见解，最后由反重力总控汇总拍板。`,
      assignments: active.map((agent) => ({
        agent,
        reason: `全员并发 · ${agent.badge}`,
        subtask: `请仅聚焦你最擅长的「${agent.role}」维度，给出差异化、不重复的核心观点。`,
      })),
    };
  }

  const maxAgents = Math.max(1, Math.min(settings?.maxAutoAgents || 3, 5));
  const bossConn = resolveConnection(boss, settings);

  // If Antigravity has a live LLM configured, ask it to produce a JSON routing plan!
  if (bossConn.mode !== 'demo') {
    try {
      const rosterDesc = specialists
        .map((a) => `- id: "${a.id}", 名称: ${a.name}, 区域: ${a.region}, 定位: ${a.role}, 专长: ${a.capabilities.join('、')}`)
        .join('\n');

      const plannerPrompt = `你是总控老大 Antigravity。请分析用户需求，从下方团队成员中挑选最合适的 1 到 ${maxAgents} 位专家并行协作，并给每位分配清晰不重叠的子任务。

可用团队成员：
${rosterDesc}

用户需求：
${prompt}

请严格只输出合法 JSON（不要 markdown 代码块，不要多余解释），格式如下：
{
  "analysis": "一句话说明你的总控拆解思路",
  "assignments": [
    { "agentId": "claude", "reason": "为什么选他", "subtask": "具体交给他的子任务" }
  ]
}`;

      const res = await invokeAgent({
        agent: boss,
        settings,
        prompt: plannerPrompt,
      });
      const jsonMatch = res.content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const validAssignments = (parsed.assignments || [])
          .map((item) => {
            const agent = specialists.find((s) => s.id === item.agentId);
            if (!agent) return null;
            return {
              agent,
              reason: item.reason || agent.role,
              subtask: item.subtask || '请结合你的专业领域给出高质量解答。',
            };
          })
          .filter(Boolean)
          .slice(0, maxAgents);

        if (validAssignments.length > 0) {
          return {
            strategy: '反重力智能总控派单 (AI 路由)',
            analysis: parsed.analysis || '已基于任务意图完成智能拆解与并行派单。',
            assignments: validAssignments,
          };
        }
      }
    } catch {
      // Fall back gracefully to heuristic router
    }
  }

  const assignments = heuristicRoute(prompt, specialists, maxAgents);
  return {
    strategy: '反重力智能总控派单',
    analysis: `我已分析任务重点，本次指派 **${assignments.map((x) => x.agent.shortName).join(' + ')}** 组成临时攻坚小组并行协作，完成后由我统一汇总交付。`,
    assignments,
  };
}

/**
 * Antigravity Boss synthesizes all specialist outputs into one executive summary.
 */
async function createBossSummary({ boss, prompt, results, settings }) {
  const succeeded = results.filter((r) => !r.error);
  if (succeeded.length <= 1) return null;

  const bossConn = resolveConnection(boss, settings);
  if (bossConn.mode !== 'demo') {
    try {
      const digest = succeeded
        .map((r) => `### ${r.agent.name}（${r.agent.role}）\n${r.content}`)
        .join('\n\n---\n\n');
      const synthPrompt = `你是总控老大 Antigravity。以下是团队成员针对用户需求「${prompt}」的各自输出。请你去重提炼，给用户一份简明扼要的「总控汇总与下一步执行建议」（300字以内，条理清晰）：\n\n${digest}`;
      const res = await invokeAgent({ agent: boss, settings, prompt: synthPrompt });
      return {
        content: res.content,
        mode: res.mode,
        model: res.model,
        latencyMs: res.latencyMs,
      };
    } catch {
      // Fallback to structured local synthesis
    }
  }

  const start = Date.now();
  const bullets = succeeded
    .map((r) => `- **${r.agent.shortName}（${r.agent.badge}）**：已完成「${r.subtask.slice(0, 34)}${r.subtask.length > 34 ? '…' : ''}」维度输出`)
    .join('\n');

  const content = `**反重力总控汇总拍板**\n\n本次协作共调度 **${succeeded.length}** 位专家并行完成交付：\n${bullets}\n\n**下一步建议**：你可以继续在群里用 \`@某位成员\` 深入追问细节，或直接告诉我「按此方案执行下一步」，我会继续分派后续任务。`;

  return {
    content,
    mode: 'orchestrator',
    model: 'Antigravity Boss Engine',
    latencyMs: Date.now() - start,
  };
}

/**
 * Main orchestration entry point with event callback for live SSE streaming or CLI output.
 */
export async function runOrchestration({
  prompt,
  config,
  mode = 'auto',
  targetAgentIds = [],
  history = [],
  onEvent = () => {},
}) {
  const { agents, settings } = config;
  const boss = agents.find((a) => a.id === 'antigravity') || agents[0];
  const specialists = agents.filter((a) => a.enabled && a.id !== 'antigravity');

  // Determine explicit agents from either UI selector or @mentions
  let explicitAgents = [];
  if (targetAgentIds && targetAgentIds.length > 0) {
    explicitAgents = targetAgentIds
      .map((id) => agents.find((a) => a.id === id && a.enabled))
      .filter(Boolean);
  } else {
    explicitAgents = parseMentions(prompt, agents);
  }

  const plan = await createBossPlan({
    boss,
    specialists,
    prompt,
    mode,
    explicitAgents,
    settings,
  });

  onEvent('boss_plan', {
    agentId: boss.id,
    agentName: boss.name,
    strategy: plan.strategy,
    analysis: plan.analysis,
    assignments: plan.assignments.map((a) => ({
      agentId: a.agent.id,
      agentName: a.agent.name,
      shortName: a.agent.shortName,
      region: a.agent.region,
      badge: a.agent.badge,
      accent: a.agent.accent,
      reason: a.reason,
      subtask: a.subtask,
    })),
  });

  // Execute all assigned specialists in parallel
  const results = await Promise.all(
    plan.assignments.map(async (assignment) => {
      const { agent, subtask } = assignment;
      onEvent('agent_start', {
        agentId: agent.id,
        agentName: agent.name,
        shortName: agent.shortName,
        role: agent.role,
        region: agent.region,
        badge: agent.badge,
        accent: agent.accent,
        avatar: agent.avatar,
        subtask,
      });

      try {
        const res = await invokeAgent({
          agent,
          settings,
          prompt,
          subtask,
          history,
        });
        const payload = {
          agentId: agent.id,
          agentName: agent.name,
          shortName: agent.shortName,
          role: agent.role,
          region: agent.region,
          badge: agent.badge,
          accent: agent.accent,
          avatar: agent.avatar,
          content: res.content,
          mode: res.mode,
          model: res.model,
          latencyMs: res.latencyMs,
          error: null,
        };
        onEvent('agent_done', payload);
        return { ...payload, agent, subtask };
      } catch (err) {
        const errPayload = {
          agentId: agent.id,
          agentName: agent.name,
          shortName: agent.shortName,
          role: agent.role,
          region: agent.region,
          badge: agent.badge,
          accent: agent.accent,
          avatar: agent.avatar,
          content: `调用失败：${err.message}\n\n请检查「配置中心」中该智能体的 API Key、Base URL 或模型名称。`,
          mode: 'error',
          model: agent.model,
          latencyMs: 0,
          error: err.message,
        };
        onEvent('agent_done', errPayload);
        return { ...errPayload, agent, subtask };
      }
    })
  );

  // Antigravity Boss final executive summary when 2+ agents collaborated
  const summary = await createBossSummary({ boss, prompt, results, settings });
  if (summary) {
    onEvent('boss_summary', {
      agentId: boss.id,
      agentName: boss.name,
      shortName: boss.shortName,
      role: boss.role,
      avatar: boss.avatar,
      accent: boss.accent,
      content: summary.content,
      mode: summary.mode,
      model: summary.model,
      latencyMs: summary.latencyMs,
    });
  }

  onEvent('done', { count: results.length });
  return { plan, results, summary };
}
