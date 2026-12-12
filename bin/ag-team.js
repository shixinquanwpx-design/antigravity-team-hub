#!/usr/bin/env node
/**
 * ag-team — 反重力多智能体团队命令行调度接口
 * 可在终端独立运行，也可被 Antigravity 原生 Skill 直接调用。
 */
import { loadDotEnv, loadConfig, saveConfig, getSanitizedConfig } from '../src/core/storage.js';
import { runOrchestration } from '../src/core/orchestrator.js';
import { PRESET_WORKFLOWS } from '../src/config/agents.js';

loadDotEnv();

const args = process.argv.slice(2);
const cmd = args[0];

function printHelp() {
  console.log(`
反重力多智能体总控 CLI (ag-team)

用法:
  ag-team ask "<任务描述>"                    由反重力总控自动拆解并派单给最合适的专家
  ag-team ask --all "<任务描述>"              全员头脑风暴模式（海内外全部专家并行回答）
  ag-team ask --agents claude,deepseek "<任务>" 指定特定智能体并行协同
  ag-team workflow <workflowId> "<任务>"      执行预设多智能体流水线
  ag-team agents                              查看全部团队成员、区域与连接状态
  ag-team workflows                           查看预设协作流水线
  ag-team config set <agentId> --key <KEY> [--model <MODEL>] [--url <BASE_URL>]
  ag-team config aggregator --key <KEY> [--url <BASE_URL>] [--enable|--disable]

示例:
  ag-team ask "帮我设计一个高并发秒杀系统并给出 Python 压测脚本"
  ag-team ask "@Claude @DeepSeek @豆包 评估一下这个 AI 创业方向"
  ag-team workflow china-office-pack "Q4 团队提效汇报"
`);
}

async function main() {
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  const config = loadConfig();

  if (cmd === 'agents') {
    const safe = getSanitizedConfig(config);
    console.log('\n📋 反重力多智能体团队花名册：\n');
    for (const a of safe.agents) {
      const status =
        a.connectionMode === 'direct'
          ? '🟢 直连真模型'
          : a.connectionMode === 'aggregator'
            ? '🔵 聚合网关'
            : '🟡 演示模式';
      console.log(`  [${a.id.padEnd(11)}] ${a.name} (${a.region}) — ${status}`);
      console.log(`                ${a.role} | 模型: ${a.model}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'workflows') {
    console.log('\n⚡ 预设多智能体协作流水线：\n');
    for (const wf of PRESET_WORKFLOWS) {
      console.log(`  ${wf.id.padEnd(18)} ${wf.name}`);
      console.log(`                     ${wf.description}`);
      console.log(`                     成员: ${wf.agents.join(', ')}\n`);
    }
    return;
  }

  if (cmd === 'config') {
    const sub = args[1];
    if (sub === 'set') {
      const agentId = args[2];
      const agent = config.agents.find((a) => a.id === agentId);
      if (!agent) {
        console.error(`❌ 未找到智能体: ${agentId}（运行 ag-team agents 查看可用 ID）`);
        process.exit(1);
      }
      for (let i = 3; i < args.length; i++) {
        if (args[i] === '--key' && args[i + 1]) agent.apiKey = args[++i];
        else if (args[i] === '--model' && args[i + 1]) agent.model = args[++i];
        else if (args[i] === '--url' && args[i + 1]) agent.baseUrl = args[++i];
        else if (args[i] === '--protocol' && args[i + 1]) agent.protocol = args[++i];
      }
      saveConfig(config);
      console.log(`✅ 已更新 ${agent.name} (${agent.id}) 配置。`);
      return;
    }

    if (sub === 'aggregator') {
      for (let i = 2; i < args.length; i++) {
        if (args[i] === '--key' && args[i + 1]) {
          config.settings.aggregatorApiKey = args[++i];
          config.settings.aggregatorEnabled = true;
        } else if (args[i] === '--url' && args[i + 1]) {
          config.settings.aggregatorBaseUrl = args[++i];
        } else if (args[i] === '--enable') {
          config.settings.aggregatorEnabled = true;
        } else if (args[i] === '--disable') {
          config.settings.aggregatorEnabled = false;
        }
      }
      saveConfig(config);
      console.log(`✅ 已更新统一聚合网关配置（状态：${config.settings.aggregatorEnabled ? '已启用' : '已关闭'}）。`);
      return;
    }

    printHelp();
    return;
  }

  if (cmd === 'ask' || cmd === 'workflow') {
    let mode = 'auto';
    let targetAgentIds = [];
    let promptParts = [];

    if (cmd === 'workflow') {
      const wfId = args[1];
      const wf = PRESET_WORKFLOWS.find((w) => w.id === wfId);
      if (!wf) {
        console.error(`❌ 未找到流水线: ${wfId}（运行 ag-team workflows 查看可用列表）`);
        process.exit(1);
      }
      targetAgentIds = wf.agents;
      promptParts = args.slice(2);
    } else {
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--all') {
          mode = 'all';
        } else if (args[i] === '--agents' && args[i + 1]) {
          targetAgentIds = args[++i].split(',').map((s) => s.trim()).filter(Boolean);
        } else {
          promptParts.push(args[i]);
        }
      }
    }

    const prompt = promptParts.join(' ').trim();
    if (!prompt) {
      console.error('❌ 请提供任务内容。');
      process.exit(1);
    }

    console.log(`\n══════════════════════════════════════════════════`);
    console.log(`📌 任务指令：${prompt}`);
    console.log(`══════════════════════════════════════════════════\n`);

    await runOrchestration({
      prompt,
      config,
      mode,
      targetAgentIds,
      onEvent: (event, data) => {
        if (event === 'boss_plan') {
          console.log(`👑 [反重力总控 · ${data.strategy}]`);
          console.log(`   ${data.analysis}`);
          for (const a of data.assignments) {
            console.log(`   → 指派 ${a.agentName} (${a.region}): ${a.reason}`);
          }
          console.log('');
        } else if (event === 'agent_done') {
          console.log(`──────────────────────────────────────────────────`);
          console.log(`🤖 ${data.agentName} [${data.region} · ${data.mode} · ${data.latencyMs}ms]`);
          console.log(`──────────────────────────────────────────────────`);
          console.log(`${data.content}\n`);
        } else if (event === 'boss_summary') {
          console.log(`══════════════════════════════════════════════════`);
          console.log(`👑 [反重力总控 · 最终汇总]`);
          console.log(`══════════════════════════════════════════════════`);
          console.log(`${data.content}\n`);
        }
      },
    });
    return;
  }

  printHelp();
}

main().catch((err) => {
  console.error('❌ 执行出错:', err.message);
  process.exit(1);
});
