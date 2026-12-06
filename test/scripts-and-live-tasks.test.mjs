import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const scriptsCore = require('../src/scripts-core.js');
const i18nCore = require('../src/i18n-core.js');
const i18nLocales = require('../src/i18n-locales.js');
const studioMain = await import('../sidecars/studio/main.mjs');

test('scripts-core parses args, CRUDs entries in scripts.json, and executes scripts with shell:false', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-scripts-'));
  try {
    assert.deepEqual(scriptsCore.parseArgsInput('--bvid BV1abc "hello world" --push'), [
      '--bvid',
      'BV1abc',
      'hello world',
      '--push',
    ]);

    const demoScript = path.join(tmpDir, 'hello.mjs');
    fs.writeFileSync(
      demoScript,
      'console.log("GREETING:" + process.argv.slice(2).join("|"));\n',
      'utf8'
    );

    const added = scriptsCore.upsertCustomScript(tmpDir, {
      name: 'Demo Echo',
      scriptPath: demoScript,
      args: '--flag "two words"',
      timeoutSec: 15,
    });
    assert.equal(added.ok, true);
    assert.equal(added.scripts.length, 1);
    const id = added.script.id;

    const runRes = await scriptsCore.runCustomScript(tmpDir, id);
    assert.equal(runRes.ok, true);
    assert.equal(runRes.exitCode, 0);
    assert.match(runRes.stdout, /GREETING:--flag\|two words/);
    assert.match(runRes.summary, /GREETING:--flag\|two words/);

    const reloaded = scriptsCore.readScriptsConfig(tmpDir);
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].lastExitCode, 0);
    assert.ok(reloaded[0].lastRunAt);

    const delRes = scriptsCore.deleteCustomScript(tmpDir, id);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.scripts.length, 0);

    // Fresh data dir automatically seeds the clean Antigravity changelog (ver) script once
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-scripts-seed-'));
    try {
      const seeded = studioMain.getScriptsApi({ dataDir: freshDir });
      assert.equal(seeded.ok, true);
      assert.equal(seeded.scripts.length, 1);
      assert.equal(seeded.scripts[0].id, 'agy_changelog_ver');
      assert.match(seeded.scripts[0].scriptPath, /fetch-agy-changelog\.mjs$/);
      // Deleting it persists empty list and does not re-seed
      scriptsCore.deleteCustomScript(freshDir, 'agy_changelog_ver');
      const afterDel = studioMain.getScriptsApi({ dataDir: freshDir });
      assert.equal(afterDel.scripts.length, 0);
    } finally {
      fs.rmSync(freshDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getLiveTasksApi queries ConversationService and tail GetCascadeTrajectorySteps for step activity details', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, body });
    if (url.includes('GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            'run-1': { stepCount: 250, status: 'CASCADE_RUN_STATUS_RUNNING' },
            'sub-1': {
              stepCount: 14,
              status: 'CASCADE_RUN_STATUS_RUNNING',
              trajectoryMetadata: { subagentSpec: { typeName: 'browser', role: 'GitHub Settings Inspector' } },
            },
            'sub-2': {
              stepCount: 9,
              status: 'CASCADE_RUN_STATUS_IDLE',
              latestExecutorTerminationReason: 'EXECUTOR_TERMINATION_REASON_USER_CANCELED',
              trajectoryMetadata: { subagentSpec: { typeName: 'worker', role: 'Swarm Worker (i18n-sonnet)' }, agentScript: { name: 'i18n-sonnet' } },
            },
          },
        }),
      };
    }
    if (url.includes('GetCascadeTrajectorySteps')) {
      assert.equal(body.stepOffset, 234);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          steps: [
            {
              type: 'CORTEX_STEP_TYPE_VIEW_FILE',
              status: 'CORTEX_STEP_STATUS_RUNNING',
              viewFile: { absolutePathUri: 'file:///d:/repo/sidecars/studio/main.mjs', startLine: 9, endLine: 39 },
              metadata: { createdAt: '2026-11-25T02:00:00Z' },
            },
          ],
        }),
      };
    }
    if (body.parentConversationId === 'run-1') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [
            { id: 'sub-1', state: { runState: 'RUN_STATE_RUNNING' } },
            { id: 'sub-2', state: { runState: 'RUN_STATE_IDLE' } },
          ],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        conversations: [
          {
            id: 'run-1',
            annotations: { title: 'Refactor Studio Sidecar' },
            state: { runState: 'RUN_STATE_RUNNING', updateTime: '2026-11-25T02:00:00Z' },
          },
          {
            id: 'idle-1',
            annotations: { title: 'Release Notes' },
            state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-11-25T01:00:00Z' },
          },
        ],
      }),
    };
  };

  const res = await studioMain.getLiveTasksApi({
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
    fetchFn: mockFetch,
    allowCdpFallback: false,
  });
  assert.equal(res.ok, true);
  assert.equal(res.available, true);
  assert.equal(res.source, 'conversation_service');
  assert.equal(res.running.length, 1);
  assert.equal(res.running[0].title, 'Refactor Studio Sidecar');
  assert.equal(res.running[0].subagentCount, 2);
  assert.equal(res.running[0].activeSubagentCount, 1);
  assert.equal(res.running[0].stepCount, 250);
  assert.equal(res.running[0].activity?.kind, 'reading_file');
  assert.equal(res.running[0].activity?.detail, 'main.mjs:10-40');
  assert.equal(res.running[0].subagents.length, 2);
  assert.equal(res.running[0].subagents[0].kind, 'subagent');
  assert.equal(res.running[0].subagents[0].title, 'GitHub Settings Inspector');
  assert.equal(res.running[0].subagents[0].state, 'running');
  assert.equal(res.running[0].subagents[0].stepCount, 14);
  assert.equal(res.running[0].subagents[1].kind, 'swarm');
  assert.equal(res.running[0].subagents[1].title, '@i18n-sonnet');
  assert.equal(res.running[0].subagents[1].state, 'stopped');
  assert.equal(res.running[0].subagents[1].stepCount, 9);
  assert.equal(res.recent.length, 1);
  assert.equal(calls.length, 4);

  // Parallel tool batch progress ignores bookkeeping steps and reports [done/total]
  const batchAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { toolCalls: [{ name: 'update_focus' }, { name: 'read_file' }, { name: 'read_file' }, { name: 'read_file' }] } },
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'update_focus' } } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_DONE', viewFile: { absolutePathUri: 'file:///d:/repo/a.js', startLine: 0, endLine: 49 } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_DONE', viewFile: { absolutePathUri: 'file:///d:/repo/b.js', startLine: 99, endLine: 199 } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_RUNNING', viewFile: { absolutePathUri: 'file:///d:/repo/c.js', startLine: 0, endLine: 19 } },
  ]);
  assert.equal(batchAct.kind, 'reading_file');
  assert.deepEqual(batchAct.batch, { done: 2, total: 3 });
  assert.equal(batchAct.detail, 'a.js:1-50, b.js:100-200');

  const thinkingAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: { thinking: 'analyzing...' } },
  ]);
  assert.equal(thinkingAct.kind, 'thinking');
  assert.equal(thinkingAct.detail, 'analyzing...');

  const respAct = studioMain.classifyLiveStepActivity([
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_GENERATING',
      plannerResponse: {
        thinking: 'done thinking',
        response: '**现在这一波改动**（右侧栏 [Claude 极简风](file:///x)）已经全部完成。',
      },
    },
  ]);
  assert.equal(respAct.kind, 'responding');
  assert.equal(respAct.detail, '现在这一波改动（右侧栏 Claude 极简风）已经全部完成。');

  // Active real tool is preserved even when trailing bookkeeping/ephemeral steps appear after it
  const trailingBookkeepingAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { toolCalls: [{ name: 'run_command' }, { name: 'run_command' }] } },
    { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Search effort badge' }) } } },
    { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Check style.css' }) } } },
    { type: 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE' },
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'update_focus' } } },
  ]);
  assert.equal(trailingBookkeepingAct.kind, 'running_command');
  assert.deepEqual(trailingBookkeepingAct.batch, { done: 1, total: 2 });
  assert.equal(trailingBookkeepingAct.detail, 'Search effort badge, Check style.css');

  // Between steps: fresh USER_INPUT -> waiting_ttft; active generating PLANNER_RESPONSE without visible thinking -> thinking (with focus, never stale file); command_status -> waiting_command
  const betweenStepsAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE', metadata: { createdAt: '2026-11-25T02:00:00Z' } },
  ]);
  assert.equal(betweenStepsAct.kind, 'waiting_ttft');

  const pendingPlannerAfterUser = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_PENDING', plannerResponse: {} },
  ]);
  assert.equal(pendingPlannerAfterUser.kind, 'waiting_ttft');

  const afterToolsDoneAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'update_focus', argumentsJson: JSON.stringify({ focus: 'Removing unused Outputs section' }) } } },
    { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_DONE', metadata: { completedAt: '2026-11-25T02:00:05Z', toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Run unit tests' }) } } },
    { type: 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE' },
  ]);
  assert.equal(afterToolsDoneAct.kind, 'thinking');
  assert.equal(afterToolsDoneAct.detail, 'Removing unused Outputs section');

  const generatingPlannerAfterTool = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_DONE', metadata: { toolCall: { name: 'update_focus', argumentsJson: JSON.stringify({ focus: 'Removing unused Outputs section' }) } } },
    { type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_DONE', viewFile: { absolutePathUri: 'file:///d:/repo/index.html', startLine: 0, endLine: 49 } },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: {} },
  ]);
  assert.equal(generatingPlannerAfterTool.kind, 'thinking');
  assert.equal(generatingPlannerAfterTool.detail, 'Removing unused Outputs section');

  const cmdStatusAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_COMMAND_STATUS', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'command_status', argumentsJson: JSON.stringify({ toolSummary: 'Wait for build' }) } } },
  ]);
  assert.equal(cmdStatusAct.kind, 'waiting_command');
  assert.equal(cmdStatusAct.detail, 'Wait for build');

  const cmdAct = studioMain.classifyLiveStepActivity([
    { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { toolCall: { name: 'run_command', argumentsJson: JSON.stringify({ toolSummary: 'Run unit tests' }) } } },
  ]);
  assert.equal(cmdAct.kind, 'running_command');
  assert.equal(cmdAct.detail, 'Run unit tests');

  const unavailable = await studioMain.getLiveTasksApi({
    env: {},
    fetchFn: mockFetch,
    allowCdpFallback: false,
  });
  assert.equal(unavailable.ok, true);
  assert.equal(unavailable.available, false);
});

test('getLiveTasksApi prioritizes active conversationId in recent/running and enriches its subagents even when another chat updated more recently', async () => {
  const studioMain = await import('../sidecars/studio/main.mjs');
  const enrichedParents = [];

  const mockFetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes('GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            'other-newer': { summary: 'build', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 7739 },
            'active-chat': { summary: 'GitHub Issue UI Enhancements', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 342 },
            'older-chat': {
              annotations: { title: 'Older Archived Page Chat' },
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 48,
              lastModifiedTime: '2026-11-20T08:00:00Z',
            },
            'sub-blank-1': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 2 },
          },
        }),
      };
    }
    if (u.includes('ListConversations') && body.parentConversationId) {
      enrichedParents.push(body.parentConversationId);
      if (body.parentConversationId === 'active-chat' || body.parentConversationId === 'older-chat') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            conversations: [
              {
                id: 'sub-blank-1',
                annotations: { title: 'Blank Test Subagent' },
                state: { runState: 'RUN_STATE_IDLE' },
                metadata: { createTime: '2026-11-27T09:42:48Z' },
              },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ conversations: [] }) };
    }
    if (u.includes('ListConversations')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [
            {
              id: 'other-newer',
              annotations: { title: 'build' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-11-27T09:44:20Z' },
            },
            {
              id: 'active-chat',
              annotations: { title: 'GitHub Issue UI Enhancements' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-11-27T09:43:05Z' },
            },
          ],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  // 1. Active conversation is second in ListConversations -> must be pinned to recent[0] and enriched
  const res = await studioMain.getLiveTasksApi({
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
    fetchFn: mockFetch,
    allowCdpFallback: false,
    conversationId: 'active-chat',
  });
  assert.equal(res.ok, true);
  assert.equal(res.running.length, 0);
  assert.equal(res.recent[0].id, 'active-chat', 'Active conversation must be first in recent when idle');
  assert.equal(res.recent[0].stepCount, 342);
  assert.equal(res.recent[0].subagentCount, 1);
  assert.equal(res.recent[0].subagents[0].title, 'Blank Test Subagent');
  assert.deepEqual(enrichedParents, ['active-chat'], 'Must enrich subagents for active-chat, not other-newer');

  // 2. Older conversation absent from ListConversations top page -> recovered from trajectorySummaries
  enrichedParents.length = 0;
  const olderRes = await studioMain.getLiveTasksApi({
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
    fetchFn: mockFetch,
    allowCdpFallback: false,
    conversationId: 'older-chat',
  });
  assert.equal(olderRes.recent[0].id, 'older-chat');
  assert.equal(olderRes.recent[0].title, 'Older Archived Page Chat');
  assert.equal(olderRes.recent[0].stepCount, 48);
  assert.equal(olderRes.recent[0].subagentCount, 1);
  assert.deepEqual(enrichedParents, ['older-chat']);
});

test('i18n-core translates split React text nodes like ["No ", "automations", " yet"] and reverts losslessly', () => {
  const prevNodeFilter = globalThis.NodeFilter;
  globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  try {
    const mkText = (val, parent) => ({ nodeType: 3, nodeValue: val, parentElement: parent, isConnected: true });
    const p = {
      nodeType: 1,
      tagName: 'P',
      childNodes: [],
      parentElement: null,
      isConnected: true,
      matches: () => false,
      closest: () => null,
      getAttribute: () => null,
      setAttribute: () => {},
      querySelectorAll: () => [],
    };
    const t1 = mkText('No ', p);
    const t2 = mkText('automations', p);
    const t3 = mkText(' yet', p);
    p.childNodes.push(t1, t2, t3);

    const nodes = [p, t1, t2, t3];
    const doc = {
      nodeType: 9,
      body: p,
      createTreeWalker: () => {
        let idx = -1;
        return {
          currentNode: null,
          nextNode() {
            idx += 1;
            if (idx >= nodes.length) return false;
            this.currentNode = nodes[idx];
            return true;
          },
        };
      },
    };
    p.ownerDocument = doc;

    const bundle = i18nLocales.resolveLocaleBundle('zh-CN');
    const tr = i18nCore.createDomTranslator(() => bundle);
    tr.setLanguage('zh-CN', doc);
    assert.equal(t1.nodeValue + t2.nodeValue + t3.nodeValue, '暂无自动化任务');
    assert.equal(t2.nodeValue, '');
    assert.equal(t3.nodeValue, '');

    tr.destroy();
    assert.equal(t1.nodeValue, 'No ');
    assert.equal(t2.nodeValue, 'automations');
    assert.equal(t3.nodeValue, ' yet');
  } finally {
    if (prevNodeFilter === undefined) delete globalThis.NodeFilter;
    else globalThis.NodeFilter = prevNodeFilter;
  }
});

test('getConversationInspectorApi returns real environment, context breakdown, connectors, skills/rules, and outputs, and openInspectorFileApi enforces sandbox boundaries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-insp-'));
  try {
    const wsDir = path.join(tmpDir, 'my-repo');
    fs.mkdirSync(path.join(wsDir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(wsDir, '.git', 'HEAD'), 'ref: refs/heads/feat/v2.2\n', 'utf8');
    fs.writeFileSync(path.join(wsDir, 'AGENTS.md'), '# Repo rules\n', 'utf8');

    const appDataDir = path.join(tmpDir, 'appdata');
    const configDir = path.join(tmpDir, 'config');
    fs.mkdirSync(path.join(appDataDir, 'mcp', 'agent-hud'), { recursive: true });
    fs.writeFileSync(path.join(appDataDir, 'mcp', 'agent-hud', 'get_hud.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(appDataDir, 'mcp', 'agent-hud', 'draft_hud.json'), '{}', 'utf8');
    // Stale uninstalled host with 0 tools should be ignored
    fs.mkdirSync(path.join(appDataDir, 'mcp', 'stale-uninstalled-host'), { recursive: true });

    fs.mkdirSync(path.join(configDir, 'skills', 'demo-skill'), { recursive: true });
    fs.writeFileSync(path.join(configDir, 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\n---\n', 'utf8');
    fs.mkdirSync(path.join(configDir, 'rules'), { recursive: true });
    fs.writeFileSync(path.join(configDir, 'rules', 'GEMINI.md'), '# User rule\n', 'utf8');

    const convId = 'conv-inspector-test-1';
    const brainDir = path.join(appDataDir, 'brain', convId);
    fs.mkdirSync(path.join(brainDir, '.system_generated'), { recursive: true });
    fs.mkdirSync(path.join(brainDir, 'scratch'), { recursive: true });
    fs.writeFileSync(path.join(brainDir, '.hidden.md'), 'secret', 'utf8');
    fs.writeFileSync(path.join(brainDir, 'analysis_report.md'), '# Report\n', 'utf8');
    fs.writeFileSync(path.join(brainDir, 'danger.ps1'), 'echo bad\n', 'utf8');

    const wsUri = 'file:///' + wsDir.replace(/\\/g, '/').replace(/^\/+/, '');
    const mockFetch = async (url) => {
      if (url.includes('GetAllCascadeTrajectories')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            trajectorySummaries: {
              [convId]: {
                stepCount: 42,
                lastModifiedTime: '2026-11-25T15:00:00Z',
                annotations: { title: 'Test Chat' },
                workspaces: [{ workspaceFolderAbsoluteUri: wsUri, branchName: 'main' }],
              },
            },
          }),
        };
      }
      if (url.includes('GetCascadeTrajectoryGeneratorMetadata')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            generatorMetadata: [
              {
                chatModel: {
                  modelDisplayName: 'Gemini 4 Neon (High)',
                  usage: {
                    inputTokens: 2000,
                    cacheReadTokens: 132500,
                    responseOutputTokens: 500,
                  },
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      estimatedTokensUsed: 120000,
                      maxContextTokens: 512000,
                      tokenBreakdown: {
                        groups: [
                          { name: 'Chat Messages', type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 100000, children: [{}, {}] },
                          { name: 'Tools', type: 'TOKEN_TYPE_TOOLS', numTokens: 12000, children: [{}] },
                          { name: 'System Prompt', type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 5000, children: [{}] },
                          { name: 'Mcp Tools', type: 'TOKEN_TYPE_MCP_TOOLS', numTokens: 3000, children: [{}] },
                        ],
                      },
                    },
                  },
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const res = await studioMain.getConversationInspectorApi({
      conversationId: convId,
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' },
      fetchFn: mockFetch,
      appDataDir,
      configDir,
    });

    assert.equal(res.ok, true);
    assert.equal(res.environment.workspaceName, 'my-repo');
    assert.equal(res.environment.branch, 'feat/v2.2', 'must read live .git/HEAD over stale LS branchName');
    assert.equal(res.context.available, true);
    assert.equal(res.context.usedTokens, 135000, 'must align total with billed prompt + response tokens');
    assert.equal(res.context.maxTokens, 512000);
    assert.equal(res.context.freeTokens, 377000);
    assert.equal(res.context.segments[0].tokens, 115000, 'calibration delta should be absorbed into messages so sum === usedTokens');
    assert.deepEqual(
      res.context.segments.map((s) => s.key),
      ['messages', 'mcpTools', 'systemTools', 'systemPrompt']
    );
    assert.equal(res.connectors.length, 1);
    assert.equal(res.connectors[0].name, 'agent-hud');
    assert.equal(res.connectors[0].toolCount, 2);
    assert.equal(res.mcpTools.length, 2);
    assert.equal(res.skills.length, 1);
    assert.equal(res.rules.length, 2);
    assert.ok(res.outputs.some((o) => o.name === 'analysis_report.md'));
    assert.ok(!res.outputs.some((o) => o.name.startsWith('.')));

    // openInspectorFileApi security checks
    const trav = await studioMain.openInspectorFileApi(
      { path: path.join(wsDir, 'AGENTS.md'), conversationId: convId },
      { appDataDir, spawnFn: () => ({ unref() {} }) }
    );
    assert.equal(trav.ok, false);
    assert.equal(trav.error, 'path_not_allowed');

    const blocked = await studioMain.openInspectorFileApi(
      { path: path.join(brainDir, 'danger.ps1'), conversationId: convId },
      { appDataDir, spawnFn: () => ({ unref() {} }) }
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error, 'blocked_extension');

    let openedArgs = null;
    const allowed = await studioMain.openInspectorFileApi(
      { path: path.join(brainDir, 'analysis_report.md'), conversationId: convId },
      {
        appDataDir,
        spawnFn: (cmd, args) => {
          openedArgs = { cmd, args };
          const child = new EventEmitter();
          queueMicrotask(() => child.emit('exit', 0));
          return child;
        },
      }
    );
    assert.equal(allowed.ok, true);
    assert.ok(openedArgs && openedArgs.args[0].endsWith('analysis_report.md'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('performStudioSelfUpdate supports non-git release archive auto-upgrade while preserving PLUGIN_DATA', async () => {
  const { execFileSync } = await import('node:child_process');
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-arch-')));
  try {
    const pluginDir = path.join(tmpDir, 'installed-plugin');
    const pluginDataDir = path.join(pluginDir, 'sidecars', 'custom-data');
    const releaseSrc = path.join(tmpDir, 'agy-claude-studio-2.2.0');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(pluginDataDir, { recursive: true });
    fs.mkdirSync(releaseSrc, { recursive: true });

    fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'marker.txt'), 'old-version', 'utf8');
    fs.writeFileSync(path.join(pluginDataDir, 'notify.json'), JSON.stringify({ enabled: true }), 'utf8');

    fs.writeFileSync(path.join(releaseSrc, 'plugin.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.0' }), 'utf8');
    fs.writeFileSync(path.join(releaseSrc, 'package.json'), JSON.stringify({ name: 'agy-claude-studio', version: '2.2.0' }), 'utf8');
    fs.writeFileSync(path.join(releaseSrc, 'marker.txt'), 'new-v2.2.0', 'utf8');
    fs.mkdirSync(path.join(releaseSrc, 'sidecars', 'custom-data'), { recursive: true });
    fs.writeFileSync(path.join(releaseSrc, 'sidecars', 'custom-data', 'notify.json'), JSON.stringify({ enabled: false }));
    fs.writeFileSync(path.join(releaseSrc, 'sidecars', 'marker.txt'), 'updated sibling');
    fs.writeFileSync(path.join(pluginDir, 'config.json'), 'local user settings');
    fs.writeFileSync(path.join(releaseSrc, 'config.json'), 'archive default settings');

    const tarFile = path.join(tmpDir, 'v2.2.0.tar.gz');
    execFileSync('tar', ['-czf', tarFile, '-C', tmpDir, 'agy-claude-studio-2.2.0']);
    const tarBuf = fs.readFileSync(tarFile);

    let reinjected = false;
    const updRes = await studioMain.performStudioSelfUpdate({
      pluginDir,
      pluginDataDir,
      targetTag: 'v2.2.0',
      fetchFn: async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => tarBuf.buffer.slice(tarBuf.byteOffset, tarBuf.byteOffset + tarBuf.byteLength),
      }),
      reinjectFn: async () => {
        reinjected = true;
      },
    });

    assert.equal(updRes.ok, true);
    assert.equal(updRes.mode, 'archive');
    assert.equal(updRes.version, '2.2.0');
    assert.equal(updRes.filesUpdated, true);
    assert.equal(updRes.reinjectOk, true);
    assert.equal(updRes.needsRestart, false);
    assert.equal(reinjected, true);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'marker.txt'), 'utf8'), 'new-v2.2.0');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'sidecars', 'marker.txt'), 'utf8'), 'updated sibling');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'config.json'), 'utf8'), 'local user settings');
    assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'notify.json'), 'utf8')).enabled, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Studio index.html inline script parses cleanly with zero syntax errors', () => {
  const html = studioMain.readStudioHtml();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1, 'Expected inline script block in sidecars/studio/index.html');
  for (const m of scripts) {
    assert.doesNotThrow(() => new Function(m[1]));
  }
});

function sidecarPollFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cs-poll-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const summary = { status: 'RUNNING', stepCount: 17, lastModifiedTime: { seconds: 1, nanos: 0 } };
  const calls = [];
  const ok = (data) => ({ ok: true, json: async () => data });
  const data = {
    GetAllCascadeTrajectories: () => ({ trajectorySummaries: { active: { ...summary } } }),
    ListConversations: ({ parentConversationId }) => ({
      conversations: parentConversationId ? [{ id: 'child' }] : [{ id: 'active', state: { runState: 'RUN_STATE_RUNNING' } }],
    }),
    GetCascadeTrajectorySteps: () => ({
      steps: [{ type: 'CORTEX_STEP_TYPE_VIEW_FILE', status: 'CORTEX_STEP_STATUS_RUNNING', viewFile: { absolutePathUri: 'file:///src/a.js' } }],
    }),
    GetCascadeTrajectoryGeneratorMetadata: () => ({ generatorMetadata: [{ chatModel: { usage: { inputTokens: 12 } } }] }),
  };
  const fetchFn = async (url, init) => {
    const method = url.split('/').pop();
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    return ok(await data[method](body));
  };
  const opts = {
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9001', ANTIGRAVITY_CSRF_TOKEN: 'one' },
    fetchFn, appDataDir: dir, configDir: dir, conversationId: 'active', allowCdpActiveLookup: false, allowCdpFallback: false,
  };
  const inspect = () => studioMain.getConversationInspectorApi(opts);
  const live = () => studioMain.getLiveTasksApi(opts);
  const count = (method) => calls.filter((c) => c.method === method).length;
  return { calls, count, data, opts, inspect, live, summary };
}

test('sidecar polling shares index reads across endpoints, and reuses only unchanged derived details', async (t) => {
  const { count, opts, inspect, live, summary } = sidecarPollFixture(t);
  const poll = () => Promise.all([live(), inspect()]);
  const counts = () => ['GetAllCascadeTrajectories', 'ListConversations', 'GetCascadeTrajectorySteps',
    'GetCascadeTrajectoryGeneratorMetadata'].map(count);
  const [[task, inspector]] = await Promise.all([poll(), poll()]);
  assert.equal(task.running[0].activity.detail, 'a.js');
  assert.equal(inspector.context.usedTokens, 12);
  assert.deepEqual(counts(), [1, 2, 1, 1], 'one summary, separate parent/root lists, one step tail and one GM request');
  await poll();
  assert.deepEqual(counts(), [1, 2, 1, 1], 'completed index entries have a short TTL');
  t.mock.timers.tick(6000);
  await poll();
  assert.deepEqual(counts(), [2, 4, 1, 1], 'fresh indexes with the same signature do not reload details');

  for (const [field, value] of [['status', 'CANCELLING'], ['lastModifiedTime', { seconds: 1, nanos: 1 }], ['stepCount', 18]]) {
    summary[field] = value;
    t.mock.timers.tick(6000);
    await poll();
  }
  assert.deepEqual(counts(), [5, 10, 4, 4], 'each revision field invalidates the detail');
  opts.env.ANTIGRAVITY_CSRF_TOKEN = 'two';
  await poll();
  opts.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:9002';
  await poll();
  const baseFetch = opts.fetchFn;
  opts.fetchFn = (...args) => baseFetch(...args);
  await poll();
  assert.deepEqual(counts(), [8, 16, 7, 7], 'address, credential and transport identities each isolate both cache layers');
  t.mock.timers.tick(30_001);
  await poll();
  assert.deepEqual(counts(), [9, 18, 8, 8], 'even a complete but stuck revision expires');
});

test('sidecar polling retries failed and empty indexes, step tails and metadata', async (t) => {
  const { count, data, opts, inspect, live } = sidecarPollFixture(t);
  const { callLanguageServer } = await import('../sidecars/studio/server/host-services.mjs');
  const loadSummary = () => callLanguageServer('GetAllCascadeTrajectories', {}, opts);
  const original = { ...data };
  data.GetAllCascadeTrajectories = () => { throw new Error('temporarily offline'); };
  assert.equal((await loadSummary()).ok, false);
  data.GetAllCascadeTrajectories = () => ({ trajectorySummaries: {} });
  assert.deepEqual((await loadSummary()).data.trajectorySummaries, {});
  Object.assign(data, original);
  data.GetCascadeTrajectorySteps = () => ({ steps: [] });
  data.GetCascadeTrajectoryGeneratorMetadata = () => ({ generatorMetadata: [] });
  assert.equal((await live()).running[0].activity, null);
  assert.equal((await inspect()).context.available, false);
  data.GetCascadeTrajectorySteps = data.GetCascadeTrajectoryGeneratorMetadata = () => { throw new Error('retry'); };
  assert.equal((await live()).running[0].activity, null);
  assert.equal((await inspect()).context.available, false);
  Object.assign(data, original);
  assert.equal((await live()).running[0].activity.detail, 'a.js');
  assert.equal((await inspect()).context.usedTokens, 12);
  for (const method of ['GetAllCascadeTrajectories', 'GetCascadeTrajectorySteps', 'GetCascadeTrajectoryGeneratorMetadata']) {
    assert.equal(count(method), 3, method);
  }
  // An action's allowlist must not trust the polling cache, even inside its TTL.
  data.GetAllCascadeTrajectories = () => ({ trajectorySummaries: {} });
  const denied = await studioMain.performEnvironmentActionApi({ action: 'reveal', path: opts.appDataDir }, {
    ...opts, revealFn: () => assert.fail('must not reveal an unlisted workspace'),
  });
  assert.equal(denied.error, 'path_not_allowed');
  assert.equal(count('GetAllCascadeTrajectories'), 4);
});

test('sidecar polling does not replace newer metadata with a slower old revision', async (t) => {
  const { count, data, inspect, summary } = sidecarPollFixture(t);
  let started, release;
  const reading = new Promise((resolve) => { started = resolve; });
  data.GetCascadeTrajectoryGeneratorMetadata = () => {
    started();
    return new Promise((resolve) => { release = resolve; });
  };
  const old = inspect();
  await reading;
  summary.lastModifiedTime = { seconds: 2 };
  t.mock.timers.tick(6000);
  const gm = (n) => ({ generatorMetadata: [{ chatModel: { usage: { inputTokens: n } } }] });
  data.GetCascadeTrajectoryGeneratorMetadata = () => gm(22);
  assert.equal((await inspect()).context.usedTokens, 22);
  release(gm(11));
  assert.equal((await old).context.usedTokens, 11);
  assert.equal((await inspect()).context.usedTokens, 22);
  assert.equal(count('GetCascadeTrajectoryGeneratorMetadata'), 2);
});

test('sidecar polling resets the metadata cursor after a truncated tail and evicts old context entries', async (t) => {
  const { calls, data, opts, inspect, summary } = sidecarPollFixture(t);
  const gm = (n) => ({ generatorMetadata: Array.from({ length: n }, () => ({ chatModel: { usage: { inputTokens: 12 } } })) });
  data.GetCascadeTrajectoryGeneratorMetadata = () => gm(7);
  await inspect();
  summary.lastModifiedTime = { seconds: 2 };
  t.mock.timers.tick(6000);
  data.GetCascadeTrajectoryGeneratorMetadata = (req) => gm(req.generatorMetadataOffset ? 0 : 1);
  await inspect();
  summary.lastModifiedTime = { seconds: 3 };
  t.mock.timers.tick(6000);
  await inspect();
  const offsets = () => calls.filter((c) => c.method === 'GetCascadeTrajectoryGeneratorMetadata').map((c) => c.body.generatorMetadataOffset || 0);
  assert.deepEqual(offsets(), [0, 4, 0, 0], 'after full fallback, the prior offset is not part of the new cursor');
  for (let i = 0; i < 16; i++) {
    opts.env.ANTIGRAVITY_CSRF_TOKEN = 'other-' + i;
    await inspect();
  }
  opts.env.ANTIGRAVITY_CSRF_TOKEN = 'one';
  await inspect();
  assert.equal(offsets().length, 21, 'bounded context LRU evicts the original credential partition');
});

test('sidecar polling never pins missing versions or an empty child list', async (t) => {
  const { calls, count, data, inspect, live, summary } = sidecarPollFixture(t);
  delete summary.lastModifiedTime;
  data.ListConversations = ({ parentConversationId }) => ({
    conversations: parentConversationId ? [] : [{ id: 'active', state: { runState: 'RUN_STATE_RUNNING' } }],
  });
  await live();
  await live();
  assert.equal(calls.filter((c) => c.body.parentConversationId).length, 2);
  assert.equal(count('GetCascadeTrajectorySteps'), 1);
  t.mock.timers.tick(3001);
  await live();
  assert.equal(count('GetCascadeTrajectorySteps'), 2, 'a partial revision expires promptly');
  data.GetAllCascadeTrajectories = () => ({ trajectorySummaries: { other: {} } });
  t.mock.timers.tick(3001);
  await inspect();
  await inspect();
  assert.equal(count('GetCascadeTrajectoryGeneratorMetadata'), 2, 'no summary for requested id: retry instead of caching');
});
