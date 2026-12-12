# 反重力多智能体总控台（Antigravity Team Hub）

以 **反重力（Antigravity）** 作为总控老大，把 **本机 CLI 代理（Claude Code CLI / Codex CLI / Ollama）+ 海外王牌 + 中国大陆与办公生态** 共 **15 位智能体** 收拢到同一个「群聊工作台 + 命令行调度引擎 + Antigravity 原生项目规则」中。

> **零外部依赖**：基于 Node.js 18+ 原生模块构建，克隆后无需 `npm install`，直接 `npm start` 秒启动。

## 团队成员矩阵（15 位）

| 分组 | 成员 | 职能定位 | 接入方式 |
| --- | --- | --- | --- |
| **总控中枢** | **反重力 Antigravity** | 总控老大 · 任务拆解、智能路由、电脑接管规划与最终汇总 | OpenAI 兼容 / 内置总控引擎 |
| **本机接管** | **Claude Code (本机 CLI)** | 本机代码库直改、多文件重构与终端执行 | 本机 `claude` 命令自动检测 |
| **本机接管** | **Codex CLI (本机 CLI)** | 本机自动化脚本、工程编码与批量测试修复 | 本机 `codex` 命令自动检测 |
| **本机接管** | **Ollama (离线模型)** | 100% 隐私本地推理，零费用、数据不出本机 | `http://localhost:11434/v1` |
| **海外王牌** | **Claude (Anthropic)** | 首席架构师 · 系统架构、代码审查与深度写作 | Anthropic 原生 / 聚合网关 |
| **海外王牌** | **Codex / GPT** | 全栈工程专家 · 编程、调试与自动化脚本 | OpenAI 原生 / 聚合网关 |
| **海外王牌** | **Gemini (Google)** | 多模态综合研究官 · 大上下文与全球视野调研 | Gemini 原生 / 聚合网关 |
| **海外王牌** | **Grok (xAI / SpaceX系)** | 前沿科技洞察官 · 实时热点与第一性原理分析 | xAI / OpenAI 兼容 |
| **国内与办公** | **DeepSeek** | 深度推理引擎 · 算法攻坚与高性价比编码 | DeepSeek / OpenAI 兼容 |
| **国内与办公** | **豆包 Doubao** | 中文全能助手 · 国内生态与日常百科 | 火山引擎 Ark |
| **国内与办公** | **Kimi** | 超长文档专家 · 论文、财报与资料精读 | Moonshot |
| **国内与办公** | **千问办公 Qwen** | 办公文档专家 · PPT 大纲、表格、周报与公文 | 通义百炼 DashScope |
| **国内与办公** | **WorkBuddy** | 职场执行搭子 · 待办拆解、SOP 与跨应用协同 | OpenAI 兼容 / Webhook |
| **国内与办公** | **智谱 GLM** | 中文工具调用、政企合规与本土企业级助手 | BigModel API |
| **国内与办公** | **MiniMax** | 创意文案、短视频脚本与高情商沟通话术 | MiniMax API |

---

## 本机一键拉取与启动

```bash
git clone https://github.com/shixinquanwpx-design/antigravity-team-hub.git
cd antigravity-team-hub
npm start
```

然后在你的本机浏览器打开 `http://localhost:3456` 即可使用可视化群聊工作台！

### 接入本机 CLI（Claude Code / Codex CLI）
如果你本机已安装（或执行以下命令安装）Claude Code / Codex CLI：
```bash
npm install -g @anthropic-ai/claude-code
npm install -g @openai/codex
```
本系统会**自动检测本机 PATH 中的 `claude` 与 `codex` 命令**，无需填额外 Key 即可显示为「本机 CLI 就绪」，由反重力总控直接通过本机子进程调度！

---

## 如何让「反重力桌面应用」左侧任务栏常驻我们的智能体团队？

Antigravity 桌面应用左侧任务栏目前暂不支持第三方自定义面板注入，但原生支持 **「项目（Projects）」常驻入口 + 仓库级 `AGENTS.md` / `.agents/skills/` 自动发现**：

1. **方案一（左侧常驻项目入口 · 推荐）**：
   - 先把本仓库克隆到你的本机（见上方命令）。
   - 在反重力桌面应用里添加/打开这个本地文件夹作为 **项目（Project）**，命名为你喜欢的名字（例如 `反重力智能体团队`）。
   - 以后每次打开反重力桌面应用，**左侧边栏直接常驻这个项目入口**；点进去发起对话，反重力会自动加载仓库根目录的 `AGENTS.md` 与 `.agents/skills/antigravity-team-hub/SKILL.md`，直接化身总控老大调度全部 15 位智能体！
2. **方案二（注册为本机全局 Skill，任意对话随时召唤）**：
   - macOS / Linux：`bash install-global-skill.sh`
   - Windows PowerShell：`.\install-global-skill.ps1`
   - 安装后，无论你在反重力桌面应用的哪个对话里，都可以直接说「用智能体团队帮我处理……」。
