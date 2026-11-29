import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import SwarmWorkbenchTabs from '../../components/swarm/SwarmWorkbenchTabs.vue'
import SwarmTaskBoard from '../../components/swarm/SwarmTaskBoard.vue'
import SwarmDiffReviewView from '../../components/swarm/SwarmDiffReviewView.vue'
import SwarmStatusRail from '../../components/swarm/SwarmStatusRail.vue'
import SwarmWorkspaceShell from '../../components/swarm/SwarmWorkspaceShell.vue'
import zh from '../../locales/zh.js'
import en from '../../locales/en.js'

const sampleRun = {
  runId: 'swarm-001',
  conversationId: 'conv-1',
  mode: 'swarm',
  goal: 'Implement Worktree isolation and Diff Review',
  status: 'ready_to_merge',
  roster: { leadAgentId: 'claude', workerAgentIds: ['codex', 'gemini'], verifierAgentId: 'claude' },
  budget: { maxTotalTokens: 10000, maxRevisionRounds: 2, usedInputTokens: 3200, usedOutputTokens: 1800 },
  activeGateId: null,
  tasks: [
    {
      taskId: 't1',
      title: 'Add Git Worktree Manager',
      description: 'Create isolated worktree leases',
      acceptanceCriteria: ['No cross-contamination'],
      dependsOn: [],
      assignedAgentId: 'codex',
      verifierAgentId: 'claude',
      writable: true,
      worktreeId: 'wt-1',
      status: 'done',
      revisionCount: 0,
      summary: 'Implemented worktree manager with 12 passing tests',
      verificationReport: {
        verifierAgentId: 'claude',
        verdict: 'approved',
        summary: 'All invariants verified',
        findings: [],
      },
      usage: { inputTokens: 2000, outputTokens: 1000, estimated: false },
    },
    {
      taskId: 't2',
      title: 'Build Diff Review UI',
      description: 'Render unified diff and merge controls',
      acceptanceCriteria: ['Shows file list'],
      dependsOn: ['t1'],
      assignedAgentId: 'gemini',
      verifierAgentId: 'claude',
      writable: true,
      worktreeId: 'wt-2',
      status: 'running',
      revisionCount: 0,
      summary: 'Working on file tree',
      verificationReport: null,
      usage: { inputTokens: 1200, outputTokens: 800, estimated: true },
    },
  ],
  mailbox: [],
}

const sampleDiff = {
  worktreeId: 'wt-1',
  branchName: 'multiwork/swarm-001/t1-abcd',
  baseCommit: '1234567',
  headCommit: '89abcde',
  hasUncommittedChanges: false,
  totalAdditions: 42,
  totalDeletions: 5,
  files: [
    {
      relativePath: 'desktop/src/worktree/worktree-manager.cjs',
      status: 'added',
      additions: 42,
      deletions: 5,
      binary: false,
      truncated: false,
      patch: '--- /dev/null\n+++ b/desktop/src/worktree/worktree-manager.cjs\n@@ -0,0 +1,2 @@\n+class WorktreeManager {}\n',
    },
  ],
}

describe('Swarm 2.0 Workbench Components & i18n', () => {
  it('defines matching zh and en locale keys for swarm and worktree UI', () => {
    expect(zh['swarm.tabs.board']).toBeTruthy()
    expect(en['swarm.tabs.board']).toBeTruthy()
    expect(zh['swarm.tabs.review']).toBeTruthy()
    expect(en['swarm.tabs.review']).toBeTruthy()
    expect(zh['worktree.mergeAction']).toBeTruthy()
    expect(en['worktree.mergeAction']).toBeTruthy()
  })

  it('SwarmWorkbenchTabs switches between board, stream, and review views', async () => {
    const wrapper = mount(SwarmWorkbenchTabs, {
      props: { modelValue: 'board', reviewCount: 2, locale: 'zh' },
    })
    const buttons = wrapper.findAll('button')
    expect(buttons.length).toBe(3)
    await buttons[2].trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['review'])
  })

  it('SwarmTaskBoard renders task cards and emits per-task control actions', async () => {
    const wrapper = mount(SwarmTaskBoard, {
      props: { run: sampleRun, locale: 'en' },
    })
    expect(wrapper.text()).toContain('Add Git Worktree Manager')
    expect(wrapper.text()).toContain('Build Diff Review UI')
    expect(wrapper.text()).toContain('approved')

    const cancelBtn = wrapper.find('[data-test="task-cancel-t2"]')
    expect(cancelBtn.exists()).toBe(true)
    await cancelBtn.trigger('click')
    expect(wrapper.emitted('control-task')?.[0]).toEqual([{ taskId: 't2', action: 'cancel' }])
  })

  it('SwarmDiffReviewView renders files, unified diff, and emits merge/discard', async () => {
    const wrapper = mount(SwarmDiffReviewView, {
      props: {
        diff: sampleDiff,
        verificationReport: sampleRun.tasks[0].verificationReport,
        locale: 'zh',
      },
    })
    expect(wrapper.text()).toContain('desktop/src/worktree/worktree-manager.cjs')
    expect(wrapper.text()).toContain('+class WorktreeManager {}')

    await wrapper.find('[data-test="worktree-merge-btn"]').trigger('click')
    expect(wrapper.emitted('merge')?.[0]).toEqual([{ worktreeId: 'wt-1', strategy: 'squash' }])

    await wrapper.find('[data-test="worktree-discard-btn"]').trigger('click')
    expect(wrapper.emitted('discard')?.[0]).toEqual([{ worktreeId: 'wt-1' }])
  })

  it('SwarmStatusRail displays token budget usage and active worktree count', () => {
    const wrapper = mount(SwarmStatusRail, {
      props: { run: sampleRun, locale: 'en' },
    })
    expect(wrapper.text()).toContain('5,000')
    expect(wrapper.text()).toContain('10,000')
  })

  it('SwarmWorkspaceShell launches a Swarm run from the Board launcher and renders tasks', async () => {
    const startCalls = []
    const prevApi = window.meldworkDesktop
    window.meldworkDesktop = {
      swarm: {
        listByConversation: async () => [],
        start: async (payload) => {
          startCalls.push(payload)
          return sampleRun
        },
        onEvent: () => () => {},
      },
      worktree: {},
    }
    try {
      const wrapper = mount(SwarmWorkspaceShell, {
        props: {
          conversationId: 'conv-1',
          isGroup: true,
          agentKinds: ['codex', 'claude'],
          allowWrite: true,
          locale: 'zh',
        },
      })
      // Switch to board tab
      const tabButtons = wrapper.findAll('[role="tab"]')
      await tabButtons[0].trigger('click')
      await wrapper.find('[data-test="swarm-goal-input"]').setValue('Build Swarm launcher')
      await wrapper.find('[data-test="swarm-start-btn"]').trigger('click')

      expect(startCalls.length).toBe(1)
      expect(startCalls[0].tasks[0].assignedAgentId).toBe('codex')
      expect(startCalls[0].tasks[0].verifierAgentId).toBe('claude')
      expect(startCalls[0].tasks[0].writable).toBe(true)
    } finally {
      window.meldworkDesktop = prevApi
    }
  })
})
