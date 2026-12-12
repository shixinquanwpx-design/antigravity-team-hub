/**
 * Antigravity Team Hub — Frontend Controller
 * Handles live SSE orchestration streaming, @mention autocomplete,
 * workflow presets, session persistence, and API key configuration.
 */

const state = {
  settings: null,
  agents: [],
  workflows: [],
  sessions: [],
  activeSessionId: null,
  mode: 'auto', // 'auto' | 'all'
  selectedTargetIds: [],
  isStreaming: false,
  editingAgentId: 'claude',
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Lightweight, safe Markdown renderer for agent replies.
 */
function renderMarkdown(md = '') {
  let text = escapeHtml(md);

  // Fenced code blocks
  text = text.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    return `<pre><code>${code.trimEnd()}</code></pre>`;
  });

  // Inline code
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');

  // Bold
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // Process lines for lists, blockquotes, paragraphs
  const lines = text.split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      out.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      out.push('</ol>');
      inOl = false;
    }
  };

  for (const line of lines) {
    if (line.startsWith('<pre>')) {
      closeLists();
      out.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) {
      closeLists();
      continue;
    }
    if (trimmed.startsWith('&gt; ')) {
      closeLists();
      out.push(`<blockquote>${trimmed.slice(5)}</blockquote>`);
    } else if (/^[-*] \[ \] /.test(trimmed)) {
      if (!inUl) {
        closeLists();
        out.push('<ul>');
        inUl = true;
      }
      out.push(`<li>☐ ${trimmed.slice(6)}</li>`);
    } else if (/^[-*] \[x\] /i.test(trimmed)) {
      if (!inUl) {
        closeLists();
        out.push('<ul>');
        inUl = true;
      }
      out.push(`<li>☑ ${trimmed.slice(6)}</li>`);
    } else if (/^[-*] /.test(trimmed)) {
      if (!inUl) {
        closeLists();
        out.push('<ul>');
        inUl = true;
      }
      out.push(`<li>${trimmed.slice(2)}</li>`);
    } else if (/^\d+\. /.test(trimmed)) {
      if (!inOl) {
        closeLists();
        out.push('<ol>');
        inOl = true;
      }
      out.push(`<li>${trimmed.replace(/^\d+\. /, '')}</li>`);
    } else {
      closeLists();
      out.push(`<p>${trimmed}</p>`);
    }
  }
  closeLists();
  return out.join('');
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function modeLabel(mode) {
  if (mode === 'cli') return '本机 CLI 就绪';
  if (mode === 'direct') return '直连真模型';
  if (mode === 'aggregator') return '聚合网关';
  if (mode === 'orchestrator') return '总控引擎';
  if (mode === 'error') return '调用异常';
  return '演示模式';
}

function activeSession() {
  return state.sessions.find((s) => s.id === state.activeSessionId) || state.sessions[0];
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

/* ==================== Renderers ==================== */

function renderSessions() {
  const container = $('sessionList');
  container.innerHTML = state.sessions
    .map(
      (s) => `
      <div class="session-item ${s.id === state.activeSessionId ? 'active' : ''}" data-session-id="${s.id}">
        <span class="session-title">${escapeHtml(s.title)}</span>
        <button class="session-del" data-del-session="${s.id}" title="删除频道">✕</button>
      </div>`
    )
    .join('');

  container.querySelectorAll('.session-item').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.dataset.delSession) return;
      state.activeSessionId = el.dataset.sessionId;
      renderAll();
      $('sidebar').classList.remove('open');
    });
  });

  container.querySelectorAll('.session-del').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.delSession;
      const res = await api(`/api/sessions/${id}`, { method: 'DELETE' });
      state.sessions = res.sessions;
      if (state.activeSessionId === id) state.activeSessionId = state.sessions[0]?.id;
      renderAll();
    });
  });
}

function renderRoster() {
  const groups = [
    { key: 'boss', title: '总控中枢 · 老大' },
    { key: 'local', title: '本机接管 · CLI & 离线模型' },
    { key: 'global', title: '海外王牌专家' },
    { key: 'china', title: '中国大陆与办公生态' },
  ];

  const liveCount = state.agents.filter((a) => a.connectionMode !== 'demo').length;
  const enabledCount = state.agents.filter((a) => a.enabled).length;
  $('rosterSummary').textContent = `${enabledCount} 位待命`;
  $('connectionSummary').textContent =
    liveCount > 0 ? `已真连 ${liveCount} / ${state.agents.length} 位智能体` : '演示模式就绪（填 Key 即切换真连）';

  const container = $('rosterGroups');
  container.innerHTML = groups
    .map((g) => {
      const members = state.agents.filter((a) => a.group === g.key);
      if (members.length === 0) return '';
      const needsCliInstall =
        g.key === 'local' && members.some((a) => a.protocol === 'cli' && a.cliMissing);
      return `
        <div class="roster-group">
          <div class="roster-group-header">
            <div class="roster-group-title">${g.title}</div>
            ${
              needsCliInstall
                ? `<button class="cli-install-btn" id="autoInstallCliBtn" type="button">⚡ 一键激活 CLI</button>`
                : ''
            }
          </div>
          ${members
            .map((a) => {
              const isSelected = state.selectedTargetIds.includes(a.id);
              return `
                <div class="agent-row ${isSelected ? 'selected' : ''} ${!a.enabled ? 'disabled' : ''}" data-agent-id="${a.id}">
                  <div class="agent-avatar" style="background:${a.accent}">${escapeHtml(a.avatar)}</div>
                  <div class="agent-info">
                    <div class="agent-name-line">
                      <span class="agent-name">${escapeHtml(a.shortName)}</span>
                      <span class="agent-badge">${escapeHtml(a.badge)}</span>
                    </div>
                    <div class="agent-subline">
                      <span class="status-dot ${a.connectionMode}"></span>
                      <span>${modeLabel(a.connectionMode)} · ${escapeHtml(a.region)}</span>
                    </div>
                  </div>
                  <button class="agent-config-btn" data-config-agent="${a.id}" title="配置 ${escapeHtml(a.name)}">⚙</button>
                </div>`;
            })
            .join('')}
        </div>`;
    })
    .join('');

  const installBtn = $('autoInstallCliBtn');
  if (installBtn) {
    installBtn.addEventListener('click', async () => {
      installBtn.disabled = true;
      installBtn.textContent = '⏳ 正在自动安装…';
      showToast('正在后台安装 Claude Code 与 Codex CLI（约 20–40 秒），请稍候…');
      try {
        const res = await api('/api/cli/install', { method: 'POST', body: JSON.stringify({}) });
        state.settings = res.settings;
        state.agents = res.agents;
        renderRoster();
        showToast('✅ ClaudeCLI 与 CodexCLI 已自动安装并接入 OpenRouter！');
      } catch (err) {
        installBtn.disabled = false;
        installBtn.textContent = '⚡ 一键激活 CLI';
        showToast(err.message);
      }
    });
  }

  container.querySelectorAll('.agent-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.dataset.configAgent) return;
      const id = row.dataset.agentId;
      if (id === 'antigravity') {
        state.selectedTargetIds = [];
        showToast('已切换回「反重力老大」自动统筹派单');
      } else {
        toggleTargetAgent(id);
      }
      renderRoster();
      renderSelectedTargets();
    });
  });

  container.querySelectorAll('.agent-config-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openSettingsDrawer('agents', btn.dataset.configAgent);
    });
  });
}

function toggleTargetAgent(id) {
  const idx = state.selectedTargetIds.indexOf(id);
  if (idx >= 0) {
    state.selectedTargetIds.splice(idx, 1);
  } else {
    state.selectedTargetIds.push(id);
  }
}

function renderSelectedTargets() {
  const container = $('selectedTargets');
  if (state.selectedTargetIds.length === 0) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = state.selectedTargetIds
    .map((id) => {
      const a = state.agents.find((x) => x.id === id);
      if (!a) return '';
      return `<span class="target-chip">@${escapeHtml(a.shortName)} <button data-remove-target="${id}">✕</button></span>`;
    })
    .join('');

  container.querySelectorAll('[data-remove-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleTargetAgent(btn.dataset.removeTarget);
      renderRoster();
      renderSelectedTargets();
    });
  });
}

function renderWorkflows() {
  const container = $('workflowChips');
  container.innerHTML = state.workflows
    .map(
      (wf) =>
        `<button class="workflow-chip" data-workflow-id="${wf.id}" title="${escapeHtml(wf.description)}">${escapeHtml(wf.name)}</button>`
    )
    .join('');

  container.querySelectorAll('.workflow-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wf = state.workflows.find((w) => w.id === btn.dataset.workflowId);
      if (!wf) return;
      state.selectedTargetIds = [...wf.agents];
      renderRoster();
      renderSelectedTargets();
      const input = $('promptInput');
      if (!input.value.trim()) {
        input.value = wf.promptTemplate;
      }
      input.focus();
      showToast(`已载入流水线：${wf.name}`);
    });
  });
}

function buildMessageElement(msg) {
  const wrapper = document.createElement('div');

  if (msg.role === 'user') {
    wrapper.className = 'msg-user-wrap';
    const meta = msg.targetAgentIds?.length
      ? `<div class="msg-user-meta">指定成员：${msg.targetAgentIds.join(', ')}</div>`
      : '';
    wrapper.innerHTML = `<div class="msg-user"><div class="msg-user-text">${escapeHtml(msg.content)}</div>${meta}</div>`;
    return wrapper;
  }

  if (msg.role === 'boss_welcome') {
    wrapper.className = 'agent-card boss-summary';
    wrapper.innerHTML = `
      <div class="card-header">
        <div class="card-identity">
          <div class="agent-avatar" style="background:#0F172A">AG</div>
          <div>
            <div class="card-name">反重力 Antigravity</div>
            <div class="card-role">总控老大 · 任务编排与电脑接管指挥官</div>
          </div>
        </div>
        <span class="meta-pill">总控在线</span>
      </div>
      <div class="md-body">${renderMarkdown(msg.content)}</div>`;
    return wrapper;
  }

  if (msg.role === 'boss_plan') {
    wrapper.className = 'boss-plan-card';
    wrapper.innerHTML = `
      <div class="card-header">
        <div class="card-identity">
          <div class="agent-avatar" style="background:#0F172A">AG</div>
          <div>
            <div class="card-name">反重力总控 · 任务拆解与派单</div>
            <div class="card-role">${escapeHtml(msg.strategy || '智能派单')}</div>
          </div>
        </div>
        <span class="meta-pill">并行调度 ${msg.assignments?.length || 0} 位专家</span>
      </div>
      <div class="plan-analysis md-body">${renderMarkdown(msg.analysis || '')}</div>
      <div class="plan-assignments">
        ${(msg.assignments || [])
          .map(
            (a) => `
          <div class="assignment-item">
            <div class="assignment-top">
              <span class="assignment-name">${escapeHtml(a.shortName || a.agentName)}</span>
              <span class="assignment-region">${escapeHtml(a.region || '')} · ${escapeHtml(a.badge || '')}</span>
            </div>
            <div class="assignment-reason">${escapeHtml(a.reason || a.subtask || '')}</div>
          </div>`
          )
          .join('')}
      </div>`;
    return wrapper;
  }

  if (msg.role === 'boss_summary') {
    wrapper.className = 'agent-card boss-summary';
    wrapper.innerHTML = `
      <div class="card-header">
        <div class="card-identity">
          <div class="agent-avatar" style="background:#0F172A">AG</div>
          <div>
            <div class="card-name">反重力总控 · 最终汇总</div>
            <div class="card-role">多智能体成果整合</div>
          </div>
        </div>
        <span class="meta-pill">${escapeHtml(msg.model || 'Boss Engine')}</span>
      </div>
      <div class="md-body">${renderMarkdown(msg.content)}</div>`;
    return wrapper;
  }

  // Specialist agent card
  wrapper.className = 'agent-card';
  wrapper.innerHTML = `
    <div class="card-header">
      <div class="card-identity">
        <div class="agent-avatar" style="background:${msg.accent || '#334155'}">${escapeHtml(msg.avatar || 'AI')}</div>
        <div>
          <div class="card-name">${escapeHtml(msg.agentName || msg.shortName)}</div>
          <div class="card-role">${escapeHtml(msg.role || '')}</div>
        </div>
      </div>
      <div class="card-meta-pills">
        ${msg.region ? `<span class="meta-pill">${escapeHtml(msg.region)}</span>` : ''}
        <span class="meta-pill ${msg.mode || 'demo'}">${modeLabel(msg.mode)}</span>
        ${msg.latencyMs ? `<span class="meta-pill">${msg.latencyMs}ms</span>` : ''}
      </div>
    </div>
    <div class="md-body">${renderMarkdown(msg.content)}</div>`;
  return wrapper;
}

function renderChat() {
  const session = activeSession();
  if (!session) return;
  $('channelTitle').textContent = session.title;

  const stream = $('chatStream');
  stream.innerHTML = '';
  for (const msg of session.messages) {
    stream.appendChild(buildMessageElement(msg));
  }
  stream.scrollTop = stream.scrollHeight;
}

function renderAll() {
  renderSessions();
  renderRoster();
  renderSelectedTargets();
  renderWorkflows();
  renderChat();
}

/* ==================== Live SSE Orchestration ==================== */

async function sendPrompt() {
  if (state.isStreaming) return;
  const input = $('promptInput');
  const prompt = input.value.trim();
  if (!prompt) return;

  const session = activeSession();
  if (!session) return;

  const targetAgentIds = [...state.selectedTargetIds];
  input.value = '';
  state.isStreaming = true;
  $('sendBtn').disabled = true;

  const userMsg = {
    role: 'user',
    content: prompt,
    targetAgentIds,
    createdAt: new Date().toISOString(),
  };
  session.messages.push(userMsg);
  const stream = $('chatStream');
  stream.appendChild(buildMessageElement(userMsg));
  stream.scrollTop = stream.scrollHeight;

  const pendingCards = new Map();

  try {
    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.id,
        prompt,
        mode: state.mode,
        targetAgentIds,
      }),
    });

    if (!res.ok || !res.body) {
      throw new Error(`服务响应异常 (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';

      for (const chunk of chunks) {
        const lines = chunk.split('\n');
        let eventName = 'message';
        let dataStr = '';
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataStr += line.slice(5).trim();
        }
        if (!dataStr) continue;
        const data = JSON.parse(dataStr);

        if (eventName === 'boss_plan') {
          const msg = { role: 'boss_plan', ...data };
          session.messages.push(msg);
          stream.appendChild(buildMessageElement(msg));
        } else if (eventName === 'agent_start') {
          const card = document.createElement('div');
          card.className = 'agent-card thinking';
          card.innerHTML = `
            <div class="card-header">
              <div class="card-identity">
                <div class="agent-avatar" style="background:${data.accent || '#334155'}">${escapeHtml(data.avatar || 'AI')}</div>
                <div>
                  <div class="card-name">${escapeHtml(data.agentName)}</div>
                  <div class="card-role">${escapeHtml(data.role || '')}</div>
                </div>
              </div>
              <span class="meta-pill">执行中</span>
            </div>
            <div class="thinking-indicator">
              <span class="spinner"></span>
              <span>正在处理子任务：${escapeHtml(data.subtask || '')}</span>
            </div>`;
          pendingCards.set(data.agentId, card);
          stream.appendChild(card);
        } else if (eventName === 'agent_done') {
          const msg = { role: 'agent', ...data };
          session.messages.push(msg);
          const finalEl = buildMessageElement(msg);
          const existing = pendingCards.get(data.agentId);
          if (existing) {
            existing.replaceWith(finalEl);
            pendingCards.delete(data.agentId);
          } else {
            stream.appendChild(finalEl);
          }
        } else if (eventName === 'boss_summary') {
          const msg = { role: 'boss_summary', ...data };
          session.messages.push(msg);
          stream.appendChild(buildMessageElement(msg));
        }
        stream.scrollTop = stream.scrollHeight;
      }
    }
  } catch (err) {
    showToast(`派单失败：${err.message}`);
  } finally {
    state.isStreaming = false;
    $('sendBtn').disabled = false;
    input.focus();
  }
}

/* ==================== @Mention Autocomplete ==================== */

function handleMentionAutocomplete() {
  const input = $('promptInput');
  const popover = $('mentionPopover');
  const val = input.value;
  const cursor = input.selectionStart;
  const before = val.slice(0, cursor);
  const match = before.match(/@([\w\u4e00-\u9fa5-]*)$/);

  if (!match) {
    popover.classList.add('hidden');
    return;
  }

  const query = match[1].toLowerCase();
  const candidates = state.agents.filter(
    (a) =>
      a.enabled &&
      a.id !== 'antigravity' &&
      (a.id.toLowerCase().includes(query) ||
        a.shortName.toLowerCase().includes(query) ||
        a.name.toLowerCase().includes(query) ||
        (a.handles || []).some((h) => h.toLowerCase().includes(query)))
  );

  if (candidates.length === 0) {
    popover.classList.add('hidden');
    return;
  }

  popover.innerHTML = candidates
    .map(
      (a) => `
      <div class="mention-item" data-mention-name="${escapeHtml(a.shortName)}">
        <div class="agent-avatar" style="background:${a.accent}">${escapeHtml(a.avatar)}</div>
        <div>
          <div class="agent-name">${escapeHtml(a.name)}</div>
          <div class="agent-subline">${escapeHtml(a.role)}</div>
        </div>
      </div>`
    )
    .join('');

  popover.classList.remove('hidden');

  popover.querySelectorAll('.mention-item').forEach((item) => {
    item.addEventListener('click', () => {
      const insertName = item.dataset.mentionName;
      const newBefore = before.replace(/@([\w\u4e00-\u9fa5-]*)$/, `@${insertName} `);
      input.value = newBefore + val.slice(cursor);
      popover.classList.add('hidden');
      input.focus();
    });
  });
}

/* ==================== Settings Drawer ==================== */

function openSettingsDrawer(tab = 'agents', agentId = null) {
  if (agentId) state.editingAgentId = agentId;
  $('drawerBackdrop').classList.remove('hidden');
  $('settingsDrawer').classList.remove('hidden');
  switchDrawerTab(tab);
  populateSettingsForms();
}

function closeSettingsDrawer() {
  $('drawerBackdrop').classList.add('hidden');
  $('settingsDrawer').classList.add('hidden');
}

function switchDrawerTab(tabName) {
  document.querySelectorAll('.drawer-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('hidden', p.id !== `tab-${tabName}`);
  });
}

function populateSettingsForms() {
  // Agent dropdown
  const select = $('agentSelect');
  select.innerHTML = state.agents
    .map((a) => `<option value="${a.id}">${escapeHtml(a.name)} (${escapeHtml(a.region)})</option>`)
    .join('');
  if (!state.agents.some((a) => a.id === state.editingAgentId)) {
    state.editingAgentId = state.agents[0]?.id;
  }
  select.value = state.editingAgentId;
  populateSelectedAgentForm();

  // Global aggregator settings
  if (state.settings) {
    $('aggEnabled').checked = Boolean(state.settings.aggregatorEnabled);
    $('aggBaseUrl').value = state.settings.aggregatorBaseUrl || 'https://openrouter.ai/api/v1';
    $('aggApiKey').value = '';
    $('aggKeyHint').textContent = state.settings.hasAggregatorKey
      ? `已配置 (${state.settings.aggregatorKeyMasked})`
      : '未配置';
    $('maxAutoAgents').value = String(state.settings.maxAutoAgents || 3);
    $('allowDemoFallback').checked = state.settings.allowDemoFallback !== false;
  }
}

function populateSelectedAgentForm() {
  const a = state.agents.find((x) => x.id === state.editingAgentId);
  if (!a) return;
  $('agentStatusBanner').innerHTML = `<strong>当前状态：</strong>${modeLabel(a.connectionMode)} · 角色：${escapeHtml(a.role)}`;
  $('agentProtocol').value = a.protocol || 'openai-compatible';
  $('agentEnabled').value = String(Boolean(a.enabled));
  $('cliConfigRow').classList.toggle('hidden', a.protocol !== 'cli');
  $('agentCliCommand').value = a.cliCommand || '';
  $('agentCliArgs').value = Array.isArray(a.cliArgs) ? a.cliArgs.join(' ') : '';
  $('agentBaseUrl').value = a.baseUrl || '';
  $('agentModel').value = a.model || '';
  $('agentAggModel').value = a.aggregatorModel || '';
  $('agentApiKey').value = '';
  $('agentKeyHint').textContent = a.hasApiKey ? `已配置 (${a.apiKeyMasked})` : '未配置（将使用聚合网关或演示模式）';
  $('agentSystemPrompt').value = a.systemPrompt || '';
  $('testResultBox').classList.add('hidden');
}

/* ==================== Event Bindings & Init ==================== */

function bindEvents() {
  $('openSettingsBtn').addEventListener('click', () => openSettingsDrawer('agents'));
  $('topbarConfigBtn').addEventListener('click', () => openSettingsDrawer('agents'));
  $('openAddAgentBtn').addEventListener('click', () => openSettingsDrawer('add'));
  $('closeDrawerBtn').addEventListener('click', closeSettingsDrawer);
  $('drawerBackdrop').addEventListener('click', closeSettingsDrawer);

  $('mobileMenuBtn').addEventListener('click', () => {
    $('sidebar').classList.toggle('open');
  });

  document.querySelectorAll('.drawer-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchDrawerTab(btn.dataset.tab));
  });

  $('agentSelect').addEventListener('change', (e) => {
    state.editingAgentId = e.target.value;
    populateSelectedAgentForm();
  });

  $('newSessionBtn').addEventListener('click', async () => {
    const created = await api('/api/sessions', { method: 'POST', body: JSON.stringify({}) });
    state.sessions.unshift(created);
    state.activeSessionId = created.id;
    renderAll();
    showToast('已创建新的协作频道');
  });

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  $('sendBtn').addEventListener('click', sendPrompt);
  $('promptInput').addEventListener('input', handleMentionAutocomplete);
  $('promptInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('mentionPopover').classList.add('hidden');
      sendPrompt();
    }
  });

  $('agentProtocol').addEventListener('change', (e) => {
    $('cliConfigRow').classList.toggle('hidden', e.target.value !== 'cli');
  });

  // Save individual agent
  $('saveAgentBtn').addEventListener('click', async () => {
    const id = state.editingAgentId;
    const payload = {
      protocol: $('agentProtocol').value,
      enabled: $('agentEnabled').value === 'true',
      cliCommand: $('agentCliCommand').value.trim(),
      cliArgs: $('agentCliArgs').value.trim().split(/\s+/).filter(Boolean),
      baseUrl: $('agentBaseUrl').value.trim(),
      model: $('agentModel').value.trim(),
      aggregatorModel: $('agentAggModel').value.trim(),
      systemPrompt: $('agentSystemPrompt').value,
    };
    const keyVal = $('agentApiKey').value.trim();
    if (keyVal) payload.apiKey = keyVal;

    const updated = await api(`/api/agents/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    state.settings = updated.settings;
    state.agents = updated.agents;
    populateSettingsForms();
    renderRoster();
    showToast('成员配置已保存');
  });

  $('clearAgentKeyBtn').addEventListener('click', async () => {
    const updated = await api(`/api/agents/${encodeURIComponent(state.editingAgentId)}`, {
      method: 'PUT',
      body: JSON.stringify({ apiKey: '__CLEAR__' }),
    });
    state.settings = updated.settings;
    state.agents = updated.agents;
    populateSettingsForms();
    renderRoster();
    showToast('已清除该成员独立 API Key');
  });

  $('testAgentBtn').addEventListener('click', async () => {
    const box = $('testResultBox');
    box.classList.remove('hidden');
    box.textContent = '正在测试连通性…';
    try {
      const res = await api(`/api/agents/${encodeURIComponent(state.editingAgentId)}/test`, {
        method: 'POST',
      });
      if (res.ok) {
        box.textContent = `✅ 连接成功 [${modeLabel(res.mode)} · ${res.latencyMs}ms]\n\n${res.content}`;
      } else {
        box.textContent = `❌ 连接失败：${res.error}`;
      }
    } catch (err) {
      box.textContent = `❌ 测试出错：${err.message}`;
    }
  });

  // Save global aggregator settings
  $('saveGlobalSettingsBtn').addEventListener('click', async () => {
    const payload = {
      aggregatorEnabled: $('aggEnabled').checked,
      aggregatorBaseUrl: $('aggBaseUrl').value.trim(),
      maxAutoAgents: Number($('maxAutoAgents').value),
      allowDemoFallback: $('allowDemoFallback').checked,
    };
    const keyVal = $('aggApiKey').value.trim();
    if (keyVal) payload.aggregatorApiKey = keyVal;

    const updated = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    state.settings = updated.settings;
    state.agents = updated.agents;
    populateSettingsForms();
    renderRoster();
    showToast('全局网关与编排设置已保存');
  });

  $('clearAggKeyBtn').addEventListener('click', async () => {
    const updated = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ aggregatorApiKey: '__CLEAR__', aggregatorEnabled: false }),
    });
    state.settings = updated.settings;
    state.agents = updated.agents;
    populateSettingsForms();
    renderRoster();
    showToast('已清除聚合网关密钥');
  });

  // Create custom agent
  $('createAgentBtn').addEventListener('click', async () => {
    const name = $('newAgentName').value.trim();
    if (!name) return showToast('请填写智能体名称');

    try {
      const updated = await api('/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          name,
          shortName: $('newAgentShort').value.trim() || name,
          group: $('newAgentGroup').value,
          badge: $('newAgentBadge').value.trim() || '自定义',
          role: $('newAgentRole').value.trim() || '自定义专家成员',
          baseUrl: $('newAgentBaseUrl').value.trim(),
          model: $('newAgentModel').value.trim(),
          apiKey: $('newAgentKey').value.trim(),
          keywords: $('newAgentKeywords').value.trim(),
        }),
      });
      state.settings = updated.settings;
      state.agents = updated.agents;
      $('newAgentName').value = '';
      $('newAgentShort').value = '';
      $('newAgentKey').value = '';
      renderRoster();
      populateSettingsForms();
      switchDrawerTab('agents');
      showToast(`已将「${name}」加入反重力团队`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

async function init() {
  bindEvents();
  const data = await api('/api/bootstrap');
  state.settings = data.settings;
  state.agents = data.agents;
  state.workflows = data.workflows;
  state.sessions = data.sessions;
  state.activeSessionId = data.sessions[0]?.id || null;
  renderAll();
}

init().catch((err) => {
  console.error(err);
  showToast(`初始化失败：${err.message}`);
});
