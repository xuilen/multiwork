<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="frontend/public/logos/multiwork-wordmark-dark.svg">
  <img src="frontend/public/logos/multiwork-wordmark.svg" width="310" alt="multiwork">
</picture>

### 把常用的 AI Agent 放进同一个本地工作台 — 现已加入 2.0 Swarm 与 Git Worktree 写隔离

在同一个本地优先的桌面工作台中编排 **Codex**、**Claude Code**、**Gemini CLI** 与 OpenAI 兼容模型 API。支持多模型并发对比，或在 **Swarm 模式** 下让多位 Agent 在独立 **Git Worktree** 中并行编码、经由 **独立对立验证者** 只读审查 Diff，最终通过 **Human Gate（人工闸门）** 安全合并。

[![Windows x64](https://img.shields.io/badge/Windows_x64-v1.1.0-186B77?style=flat-square&logo=windows)](https://github.com/xuilen/multiwork/releases/download/v1.1.0/multiwork-1.1.0-windows-x64.zip)
[![CI](https://img.shields.io/github/actions/workflow/status/xuilen/multiwork/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xuilen/multiwork/actions/workflows/ci.yml)
[![产品官网](https://img.shields.io/badge/官网-在线访问-297780?style=flat-square&logo=githubpages)](https://xuilen.github.io/multiwork/)
[![Electron](https://img.shields.io/badge/Electron-39-293442?style=flat-square&logo=electron)](desktop/package.json)
[![Vue 3](https://img.shields.io/badge/Vue-3.4-35495E?style=flat-square&logo=vue.js)](frontend/package.json)
[![License](https://img.shields.io/badge/License-Apache_2.0-426457?style=flat-square)](LICENSE)

**[访问产品官网](https://xuilen.github.io/multiwork/)** · **[下载 Windows 版 (v1.1.0)](https://github.com/xuilen/multiwork/releases/download/v1.1.0/multiwork-1.1.0-windows-x64.zip)** · [版本说明](https://github.com/xuilen/multiwork/releases/tag/v1.1.0) · [English](README.md)

</div>

---

## 工作台实览

![multiwork 群聊，两个 Agent 在同一个任务下给出各自的建议](assets/readme/multiwork-conversation.png)

> **本地优先设计：** 对话记录、任务状态、运行检查点与 Git Worktree 均保存在本机。无需云端 Agent 集群、无需必选后端服务，凭据仅通过操作系统安全存储保存。

---

## 2.0 核心升级：Swarm 工程协作工作台

已在 `main` 分支（源码运行）落地，**multiwork 2.0** 在完整复用 13+ 原生 CLI 与 API 适配器的基础上，构建了确定性的本地 Swarm 工程协作内核：

```mermaid
flowchart LR
  U["用户目标与边界"] --> K["Swarm 内核 (DAG 调度器 + Mailbox)"]
  K --> W1["Worker A (Codex)<br/>独立 Git Worktree #1"]
  K --> W2["Worker B (Claude Code)<br/>独立 Git Worktree #2"]
  W1 --> V["独立验证者 (Verifier)<br/>只读权限 · verifier != worker"]
  W2 --> V
  V -->|"打回修订"| K
  V -->|"通过 + 测试证据"| G["Human Gate 人工闸门 & Diff 审阅"]
  G -->|"安全 Squash 合并"| M["目标分支 + 自动清理 Worktree"]
```

| 核心能力 | 解决什么问题 |
| --- | --- |
| **DAG 任务板与结构化 Mailbox** | 将复杂需求拆解为带依赖关系的 `SwarmTask` 任务图，自动检测循环依赖、按拓扑并发派发、隔离单点失败，并通过结构化消息（`handoff` / `blocker` / `review_finding` / `decision`）交接上下文。 |
| **Git Worktree 写隔离** | 可写任务自动在受管路径下分配独立分支与工作树（`multiwork/swarm-<runId>/<taskId>`），多 Agent 并行改代码互不覆盖；非 Git 目录显式降级为单写者串行锁。 |
| **独立对立验证者（Independent Verifier）** | 在调度层硬约束 `verifierAgentId !== workerAgentId`。验证者仅以只读权限接收验收标准、Unified Diff 与测试输出证据，输出结构化结论并驱动有上限的自动返工闭环。 |
| **统一 Diff 审阅与安全合并** | 查看每个 Worktree 的文件级变更统计与 Unified Diff；合并前自动检查主工作区脏状态与合并冲突（fail-closed 保护未提交改动），支持一键丢弃与孤儿 Worktree 清理。 |
| **Human Gate 人工闸门与 Run Ledger** | 写权限授权、Token 预算警戒与最终合并前显式审批；原子检查点在应用崩溃重启后将未终结运行收敛为 `interrupted`，绝不静默自动重跑写任务。 |

---

## 选择协作方式

| 模式 / 场景 | 在 multiwork 里怎么做 |
| --- | --- |
| **单兵直连（Direct）** | 与选定的单个 Agent 专注对话，支持时保留原生 CLI 会话与 Token 统计。 |
| **并发回复（Concurrent）** | 将同一份冻结任务快照同时发给多位 Agent，完成后即刻展示，可随时单独停止慢模型。 |
| **Swarm 协作与自动讨论** | 通过 DAG 任务板分工、独立 Git Worktree 并行编码、独立验证者审查与人工闸门完成可靠代码交付。 |
| **Token 用量与额度追踪** | 首页按今天 / 近 7 天 / 全部时间汇总输入输出 Token，支持的 Codex 会话同步展示带时间戳的额度窗口快照。 |
| **任务看板与快速续接** | 按待处理、进行中、已完成浏览本机任务，点击卡片直接回到原始对话或 Swarm 现场。 |

---

## 支持的 Agent

直接检测并调用本机已安装的原生 Agent CLI，无需厂商绑定或网关魔改：

`Codex` · `Claude Code` · `Gemini CLI` · `Qwen Code` · `Kimi Code` · `MiMo Code` · `OpenCode` · `OpenCodeReview` · `Hermes` · `Zcode` · `Pi Agent` · `OpenClaw` · `WorkBuddy` · `OpenAI 兼容 API` · `Agent Connector SDK`

各 Agent 的配置说明与能力支持请见 [Agent 目录](CATALOG.zh-CN.md)。

---

## 快速开始

### 方式一：下载 Windows x64 预编译版（v1.1.0）

1. 下载 [multiwork-1.1.0-windows-x64.zip](https://github.com/xuilen/multiwork/releases/download/v1.1.0/multiwork-1.1.0-windows-x64.zip)，完整解压到一个文件夹后双击 `multiwork.exe` 启动（已内置 Electron 运行环境）。
2. 使用原生 CLI 时，先在终端完成对应工具的登录并确认能独立回复，再到工作台的 **Agent 设置** 刷新检测；多模型 API 可分别配置兼容 Chat Completions 的地址与凭据。
3. 新建会话、选好成员并发送任务。仅在需要 Agent 修改文件时，再为会话选择工作目录并开启写入权限。

ZIP 的 SHA-256 校验文件与验证说明位于 [v1.1.0 发布页](https://github.com/xuilen/multiwork/releases/tag/v1.1.0)。

### 方式二：从源码运行（体验 2.0 Swarm 与 Worktree 工作台）

需要 **Node.js 22.12+** 及 **npm**。在仓库根目录执行：

```sh
npm --prefix frontend ci
npm --prefix desktop ci
npm --prefix desktop run dev
```

运行本地验证套件：

```sh
npm --prefix frontend test
node --test meldwork-landing/test/landing.test.cjs
npm --prefix desktop test
```

---

## 安全边界与本地优先原则

- **主进程隔离执行**：所有 CLI 与 Git 子进程仅在 Electron 主进程中按参数白名单执行，禁止 Shell 拼接注入。
- **窄接口与路径脱敏**：渲染进程永不获取本机可执行文件路径、原始凭据或宿主机敏感绝对路径（仅暴露脱敏的 `worktreeId` 与相对变更路径）。
- **系统级凭据存储**：API Key 仅通过操作系统安全存储保存，不提供明文回退。
- **写入显式授权**：工作区写权限默认关闭并按需开启；选定的 Agent 仅向其自身 CLI 或 API 配置的模型服务发送请求。

---

## 相关文档

[产品官网](https://xuilen.github.io/multiwork/) · [Agent 目录](CATALOG.zh-CN.md) · [桌面端配置](desktop/README.md) · [系统架构](architecture.md) · [安全策略](SECURITY.md) · [贡献指南](CONTRIBUTING.md)

## 来源与许可

此发行项目由 xuilen 独立维护，公开提交历史从 Windows 发行快照开始。应用基于 [Meldwork](https://github.com/Ryder-Sun/Meldwork) 开发，沿用 **Apache License 2.0** 开源协议（允许商用、私用、修改与再分发）。原作者和第三方标识的归属记录在随包分发的声明中。

[许可证](LICENSE) · [版权声明](NOTICE) · [商业使用说明](COMMERCIAL_USE.md)
