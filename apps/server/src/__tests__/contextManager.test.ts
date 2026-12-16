import type { AgentMessage } from '@mariozechner/pi-agent-core';
import type { ManagerMessageDTO } from '@buddy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COMPANION_HISTORY_SOFT_CAP_TOKENS,
  MANAGER_HISTORY_SOFT_CAP_TOKENS,
  computeHistoryTokenBudget,
  estimateContextTokens,
  getManagerCompactionCheckpoint,
  prepareManagerContext,
  pruneMessagesToTokenBudget,
} from '../agent/contextManager.js';
import { clearManagerMessages } from '../agent/managerAgent.js';
import { createModelRuntime } from '../agent/modelFactory.js';
import type { AppConfig } from '../config.js';
import { openDatabase, type DatabaseHandle } from '../db/client.js';
import { seedDatabase } from '../db/seed.js';

function makeTestConfig(): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir: '/tmp/buddy-ctx-test',
    familyAccessPassword: 'test',
    parentPin: '1234',
    sessionSecret: 'secret',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-test',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

function makeAssistantText(text: string, totalTokens = 0): AgentMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'test',
    model: 'test-model',
    usage: {
      input: totalTokens > 0 ? Math.floor(totalTokens * 0.8) : 0,
      output: totalTokens > 0 ? Math.ceil(totalTokens * 0.2) : 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
}

describe('Automatic Context Manager (pi-agent-core)', () => {
  const handles: DatabaseHandle[] = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.close();
    }
  });

  it('scales history budget proportionally for small models and enforces soft caps for huge windows', () => {
    const smallBudget = computeHistoryTokenBudget({
      contextWindow: 8192,
      maxTokens: 2048,
      systemPrompt: '系统提示词',
      toolCount: 1,
      softCapTokens: COMPANION_HISTORY_SOFT_CAP_TOKENS,
    });
    expect(smallBudget).toBeGreaterThan(2000);
    expect(smallBudget).toBeLessThan(5000);

    const hugeCompanionBudget = computeHistoryTokenBudget({
      contextWindow: 1_000_000,
      maxTokens: 8192,
      systemPrompt: '系统提示词',
      toolCount: 1,
      softCapTokens: COMPANION_HISTORY_SOFT_CAP_TOKENS,
    });
    expect(hugeCompanionBudget).toBe(COMPANION_HISTORY_SOFT_CAP_TOKENS);

    const hugeManagerBudget = computeHistoryTokenBudget({
      contextWindow: 200_000,
      maxTokens: 8192,
      systemPrompt: '系统提示词',
      toolCount: 4,
      softCapTokens: MANAGER_HISTORY_SOFT_CAP_TOKENS,
    });
    expect(hugeManagerBudget).toBe(MANAGER_HISTORY_SOFT_CAP_TOKENS);
  });

  it('prefers real provider usage tokens plus incremental estimate', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '你好', timestamp: 1 },
      makeAssistantText('你好呀！', 500),
      { role: 'user', content: '请问天空为什么是蓝色的？', timestamp: 2 },
    ];
    const total = estimateContextTokens(messages, 'ignored-when-real-usage-exists');
    expect(total).toBeGreaterThan(500);
    expect(total).toBeLessThan(560);
  });

  it('prunes oldest turns to budget while strictly preserving assistant(toolCall) + toolResult atomic pairs', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '很早以前的对话内容'.repeat(30), timestamp: 1 },
      makeAssistantText('很早以前的回复内容'.repeat(30)),
      { role: 'user', content: '帮我画火山喷发原理图', timestamp: 2 },
      {
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id: 'tc_1',
            name: 'open_science_canvas',
            arguments: { title: '火山喷发原理' },
          },
        ],
        api: 'openai-completions',
        provider: 'test',
        model: 'test-model',
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse',
        timestamp: 3,
      },
      {
        role: 'toolResult',
        toolCallId: 'tc_1',
        toolName: 'open_science_canvas',
        content: [{ type: 'text', text: '画布已开始后台绘制' }],
        isError: false,
        timestamp: 4,
      },
      makeAssistantText('火山喷发是因为地下岩浆压力很大！'),
    ];

    // Tight budget should drop the first two old messages but keep the toolCall + toolResult pair intact
    const pruned = pruneMessagesToTokenBudget(messages, 180);
    expect(pruned.prunedCount).toBeGreaterThan(0);

    // Every toolResult in kept messages MUST be preceded by its assistant toolCall
    for (let i = 0; i < pruned.messages.length; i++) {
      if (pruned.messages[i]!.role === 'toolResult') {
        expect(i).toBeGreaterThan(0);
        expect(pruned.messages[i - 1]!.role).toBe('assistant');
      }
    }
    expect(pruned.messages.some((m) => m.role === 'toolResult')).toBe(true);
  });

  it('compacts Manager AI history with persistent checkpoint, reuses it on next turn, and clears on reset', async () => {
    const config = makeTestConfig();
    const dbHandle = openDatabase(':memory:');
    handles.push(dbHandle);
    seedDatabase(dbHandle.db, config);
    const mockRuntime = createModelRuntime(config, true);

    const priorMessages: ManagerMessageDTO[] = [];
    for (let i = 0; i < 8; i++) {
      priorMessages.push({
        id: `m_${i}`,
        childId: 'child_dabao',
        role: i % 2 === 0 ? 'parent' : 'manager',
        content:
          i % 2 === 0
            ? `第 ${i} 轮家长提问：最近孩子写作业有点拖拉，而且晚上怕黑，希望奥特曼多鼓励他。`
            : `第 ${i} 轮管理者回复：好的，我已经记录了孩子近期的情绪摘要，并为您安排了温和引导策略。`,
        toolActions: [],
        createdAt: new Date(1_700_000_000_000 + i * 1000).toISOString(),
      });
    }

    // 1. Trigger compaction with a tight budget override
    const first = await prepareManagerContext({
      db: dbHandle.db,
      childId: 'child_dabao',
      allPriorMessages: priorMessages,
      contextWindow: 128000,
      maxTokens: 4096,
      systemPrompt: 'manager prompt',
      toolCount: 4,
      compactorRuntime: mockRuntime,
      budgetOverrideTokens: 160,
    });

    expect(first.compacted).toBe(true);
    expect(first.summaryText).toBeTruthy();
    expect(first.keptMessages.length).toBeGreaterThanOrEqual(2);
    expect(first.keptMessages.length).toBeLessThan(priorMessages.length);

    const savedCheckpoint = getManagerCompactionCheckpoint(dbHandle.db, 'child_dabao');
    expect(savedCheckpoint).not.toBeNull();
    expect(savedCheckpoint?.summaryText).toBe(first.summaryText);

    // 2. Subsequent turn with same history reuses checkpoint without re-compacting
    const second = await prepareManagerContext({
      db: dbHandle.db,
      childId: 'child_dabao',
      allPriorMessages: priorMessages,
      contextWindow: 128000,
      maxTokens: 4096,
      systemPrompt: 'manager prompt',
      toolCount: 4,
      compactorRuntime: mockRuntime,
      budgetOverrideTokens: 400,
    });
    expect(second.compacted).toBe(false);
    expect(second.summaryText).toBe(first.summaryText);
    expect(second.keptMessages.length).toBe(first.keptMessages.length);

    // 3. Clearing manager messages also clears the compaction checkpoint
    clearManagerMessages(dbHandle.db, 'child_dabao');
    expect(getManagerCompactionCheckpoint(dbHandle.db, 'child_dabao')).toBeNull();
  });
});
