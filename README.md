<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="frontend/public/logos/multiwork-wordmark-dark.svg">
  <img src="frontend/public/logos/multiwork-wordmark.svg" width="310" alt="multiwork">
</picture>

### One local workspace for your AI agents — now with 2.0 Swarm & Git Worktree isolation

Orchestrate **Codex**, **Claude Code**, **Gemini CLI**, and OpenAI-compatible APIs in one local-first desktop workbench. Compare replies in parallel, or run a **Swarm** where agents code in isolated **Git Worktrees**, get audited by an **Independent Verifier**, and merge safely through a **Human Gate**.

[![Windows x64](https://img.shields.io/badge/Windows_x64-v1.1.0-186B77?style=flat-square&logo=windows)](https://github.com/xuilen/multiwork/releases/download/v1.1.0/multiwork-1.1.0-windows-x64.zip)
[![CI](https://img.shields.io/github/actions/workflow/status/xuilen/multiwork/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xuilen/multiwork/actions/workflows/ci.yml)
[![Website](https://img.shields.io/badge/Website-Live-297780?style=flat-square&logo=githubpages)](https://xuilen.github.io/multiwork/)
[![Electron](https://img.shields.io/badge/Electron-39-293442?style=flat-square&logo=electron)](desktop/package.json)
[![Vue 3](https://img.shields.io/badge/Vue-3.4-35495E?style=flat-square&logo=vue.js)](frontend/package.json)
[![License](https://img.shields.io/badge/License-Apache_2.0-426457?style=flat-square)](LICENSE)

**[Explore the Website](https://xuilen.github.io/multiwork/)** · **[Download for Windows (v1.1.0)](https://github.com/xuilen/multiwork/releases/download/v1.1.0/multiwork-1.1.0-windows-x64.zip)** · [Release Notes](https://github.com/xuilen/multiwork/releases/tag/v1.1.0) · [简体中文](README.zh-CN.md)

</div>

---

## Inside the workspace

![A multiwork group conversation with two agents reviewing a desktop release](assets/readme/multiwork-conversation.png)

> **Local-first by design:** Conversations, task state, run ledgers, and Git Worktrees stay on your machine. No cloud agent fleet, no mandatory backend server, and no plaintext secret storage.

---

## What's New in 2.0 (Swarm Workbench)

Available on `main` (run from source), **multiwork 2.0** adds a deterministic local Swarm engine on top of the existing 13+ native CLI and API adapters:

```mermaid
flowchart LR
  U["User Goal & Boundaries"] --> K["Swarm Kernel (DAG Scheduler + Mailbox)"]
  K --> W1["Worker A (Codex)<br/>Git Worktree #1"]
  K --> W2["Worker B (Claude Code)<br/>Git Worktree #2"]
  W1 --> V["Independent Verifier<br/>Read-Only · verifier != worker"]
  W2 --> V
  V -->|"Changes Requested"| K
  V -->|"Approved + Test Evidence"| G["Human Gate & Diff Review"]
  G -->|"Safe Squash Merge"| M["Target Branch + Worktree Cleanup"]
```

| Capability | What it does |
| --- | --- |
| **DAG Task Board & Mailbox** | Decompose work into `SwarmTask` nodes with cycle detection, topological scheduling, failure isolation, and structured peer handoffs (`handoff`, `blocker`, `review_finding`, `decision`). |
| **Git Worktree Write Isolation** | Writable tasks automatically run in managed, isolated Git Worktrees (`multiwork/swarm-<runId>/<taskId>`) so parallel coding agents never overwrite each other. Non-Git folders fail closed to a single-writer serial lock. |
| **Independent Adversarial Verifier** | Enforces `verifierAgentId !== workerAgentId` at the scheduler layer. Verifiers run read-only with only acceptance criteria, Unified Diff, and test output evidence — triggering bounded revision loops on `changes_requested`. |
| **Unified Diff Review & Safe Merge** | Inspect file-level stats and unified diffs per worktree, then squash-merge back to your target branch with dirty-tree detection, conflict fail-closed rollback, and automatic orphan worktree cleanup. |
| **Human Gate & Run Ledger** | Explicit approval gates for write access, token budgets, and final merges. Atomic checkpoints reconcile interrupted runs safely after crashes or restarts without silently re-running write tasks. |

---

## Ways to work

| Mode / Goal | How it works in multiwork |
| --- | --- |
| **Direct** | Focus with one selected Agent while preserving its native CLI session and token tracking. |
| **Concurrent Responses** | Send the same frozen prompt snapshot to multiple Agents in parallel, compare replies as they arrive, and stop individual participants anytime. |
| **Swarm & Auto Discussion** | Coordinate multi-step engineering tasks with DAG scheduling, isolated Git Worktrees, peer review, and Independent Verification before merge. |
| **Usage & Quota Tracking** | Inspect per-agent runs, reported input/output token totals (Today / 7 Days / All Time), and dated Codex quota windows from saved replies. |
| **Task Board & Resume** | Jump back to any conversation or Swarm run from the home task board grouped by status. |

---

## Supported Agents

Works natively with the Agent CLIs already installed on your machine — no vendor lock-in or gateway wrapper required:

`Codex` · `Claude Code` · `Gemini CLI` · `Qwen Code` · `Kimi Code` · `MiMo Code` · `OpenCode` · `OpenCodeReview` · `Hermes` · `Zcode` · `Pi Agent` · `OpenClaw` · `WorkBuddy` · `OpenAI-Compatible APIs` · `Agent Connector SDK`

See [CATALOG.md](CATALOG.md) for setup notes and capabilities per Agent.

---

## Quick start

### Option 1: Windows x64 Binary (v1.1.0)

1. Download [multiwork-1.1.0-windows-x64.zip](https://github.com/xuilen/multiwork/releases/download/v1.1.0/multiwork-1.1.0-windows-x64.zip), extract the entire archive into one folder, and launch `multiwork.exe` (includes the Electron runtime).
2. For native CLIs, complete their own sign-in in your terminal and refresh discovery in **Agent Settings**. For API models, configure Chat Completions-compatible endpoints and OS-secured credentials.
3. Start a conversation, select participants, and send a prompt. Enable workspace write access only when a task calls for file changes.

SHA-256 checksums and release verification notes are published on the [v1.1.0 release page](https://github.com/xuilen/multiwork/releases/tag/v1.1.0).

### Option 2: Run from source (includes 2.0 Swarm & Worktree Workbench)

Requires **Node.js 22.12+** and **npm**. From the repository root:

```sh
npm --prefix frontend ci
npm --prefix desktop ci
npm --prefix desktop run dev
```

Run the verification suites locally:

```sh
npm --prefix frontend test
node --test meldwork-landing/test/landing.test.cjs
npm --prefix desktop test
```

---

## Security & Local-First Boundaries

- **Main-process execution only:** All CLI and Git subprocesses run in the Electron main process with strict argument allowlists (no shell interpolation).
- **Narrow, sanitized Preload IPC:** Renderer code never receives host executable paths, raw credentials, or sensitive absolute worktree paths (only sanitized `worktreeId` and relative diff paths).
- **OS-backed secrets:** API keys are stored only via operating-system secure storage with no plaintext fallback.
- **Opt-in writes:** Workspace modification requires explicit user authorization; selected Agents only contact the model providers configured in their own CLI or API settings.

---

## Documentation

[Product Website](https://xuilen.github.io/multiwork/) · [Agent Catalog](CATALOG.md) · [Desktop Setup](desktop/README.md) · [Architecture](architecture.md) · [Security Policy](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Credits and license

xuilen independently maintains this distribution of multiwork. Its public history starts with the Windows distribution snapshot. The application builds on [Meldwork](https://github.com/Ryder-Sun/Meldwork) and is distributed under the **Apache License 2.0**. Commercial use, private use, modification, and redistribution are permitted under the license terms. The distribution includes the original copyright and third-party notices.

[License](LICENSE) · [Notices](NOTICE) · [Commercial Use](COMMERCIAL_USE.md)
