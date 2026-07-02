import { describe, expect, test } from 'vitest';
import type { PromptChoice } from '../../src/core/dependencies.js';
import {
  filterChoices,
  pickFromLargeList,
  requireTtyForInteractive,
  selectFromShortList,
  type SearchPrompt,
  type SearchPromptConfig,
  type SelectPrompt,
  type SelectPromptConfig
} from '../../src/ui/pick.js';

function createChoices(names: readonly string[]): readonly PromptChoice<string>[] {
  return names.map((name) => ({
    name,
    value: name
  }));
}

function createNumberedChoices(prefix: string, count: number): readonly PromptChoice<string>[] {
  return Array.from({ length: count }, (_, index) => {
    const serial = String(index + 1).padStart(2, '0');

    return {
      name: `${prefix} ${serial}`,
      value: `${prefix} ${serial}`
    };
  });
}

function expectTtyRequired(result: Awaited<ReturnType<typeof pickFromLargeList<string>>>): void {
  expect(result).toEqual({
    ok: false,
    error: {
      code: 'TTY_REQUIRED',
      message: '当前环境没有可用 TTY，无法使用交互式选择；请改用 mihomoctl node use <节点名>。'
    }
  });
}

describe('filterChoices', () => {
  test('返回全部匹配项且没有固定上限', () => {
    const matchingChoices = createNumberedChoices('HK', 80);
    const choices = [
      ...matchingChoices,
      {
        name: '日本 01',
        value: '日本 01'
      }
    ];

    const result = filterChoices(choices, 'HK');

    expect(result).toHaveLength(80);
    expect(result.map((choice) => choice.value)).toEqual(matchingChoices.map((choice) => choice.value));
  });

  test('使用大小写不敏感包含式过滤', () => {
    const choices = createChoices(['HK 01', '日本 01', 'SG 01']);

    const result = filterChoices(choices, 'hk');

    expect(result.map((choice) => choice.value)).toEqual(['HK 01']);
  });

  test('空白 term 返回全部候选且使用新数组', () => {
    const choices = createChoices(['HK 01', '日本 01']);

    const result = filterChoices(choices, '   ');

    expect(result).toEqual(choices);
    expect(result).not.toBe(choices);
  });
});

describe('requireTtyForInteractive', () => {
  test('无 TTY 时返回精确错误消息', () => {
    const result = requireTtyForInteractive(
      { stdin: false, stdout: true },
      'mihomoctl node use <节点名>'
    );

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TTY_REQUIRED',
        message: '当前环境没有可用 TTY，无法使用交互式选择；请改用 mihomoctl node use <节点名>。'
      }
    });
  });

  test('stdin 和 stdout 可用时返回 ok', () => {
    const result = requireTtyForInteractive(
      { stdin: true, stdout: true },
      'mihomoctl node use <节点名>'
    );

    expect(result).toEqual({
      ok: true,
      value: undefined
    });
  });
});

describe('pickFromLargeList', () => {
  test('传入受限 pageSize 且 source 返回完整过滤结果', async () => {
    const matchingChoices = createNumberedChoices('HK', 80);
    const choices = [
      ...matchingChoices,
      {
        name: '日本 01',
        value: '日本 01'
      }
    ];
    let capturedConfig: SearchPromptConfig<string> | undefined;
    const fakeSearch: SearchPrompt<string> = async (config) => {
      capturedConfig = config;
      return 'HK 02';
    };

    const result = await pickFromLargeList({
      tty: { stdin: true, stdout: true },
      message: '选择节点',
      choices,
      alternativeCommandText: 'mihomoctl node use <节点名>',
      searchPrompt: fakeSearch
    });

    expect(result).toEqual({
      ok: true,
      value: 'HK 02'
    });
    expect(capturedConfig).toBeDefined();

    if (capturedConfig === undefined) {
      throw new Error('未捕获 search 配置');
    }

    expect(capturedConfig.pageSize).toBe(12);
    expect(capturedConfig.pageSize).toBeGreaterThanOrEqual(10);
    expect(capturedConfig.pageSize).toBeLessThanOrEqual(15);

    const sourceResult = await capturedConfig.source('hk', {
      signal: new AbortController().signal
    });

    expect(sourceResult).toHaveLength(80);
  });

  test('无 TTY 时不调用 search', async () => {
    let searchCalls = 0;
    const fakeSearch: SearchPrompt<string> = async () => {
      searchCalls += 1;
      return 'HK 01';
    };

    const result = await pickFromLargeList({
      tty: { stdin: false, stdout: true },
      message: '选择节点',
      choices: createChoices(['HK 01']),
      alternativeCommandText: 'mihomoctl node use <节点名>',
      searchPrompt: fakeSearch
    });

    expectTtyRequired(result);
    expect(searchCalls).toBe(0);
  });
});

describe('selectFromShortList', () => {
  test('调用 select 并传入候选列表', async () => {
    const choices = createChoices(['start', 'stop']);
    let capturedConfig: SelectPromptConfig<string> | undefined;
    const fakeSelect: SelectPrompt<string> = async (config) => {
      capturedConfig = config;
      return 'start';
    };

    const result = await selectFromShortList({
      tty: { stdin: true, stdout: true },
      message: '选择操作',
      choices,
      alternativeCommandText: 'mihomoctl service start',
      selectPrompt: fakeSelect
    });

    expect(result).toEqual({
      ok: true,
      value: 'start'
    });
    expect(capturedConfig).toBeDefined();

    if (capturedConfig === undefined) {
      throw new Error('未捕获 select 配置');
    }

    expect(capturedConfig.choices).toEqual(choices);
  });

  test('无 TTY 时不调用 select', async () => {
    let selectCalls = 0;
    const fakeSelect: SelectPrompt<string> = async () => {
      selectCalls += 1;
      return 'start';
    };

    const result = await selectFromShortList({
      tty: { stdin: true, stdout: false },
      message: '选择操作',
      choices: createChoices(['start']),
      alternativeCommandText: 'mihomoctl service start',
      selectPrompt: fakeSelect
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TTY_REQUIRED',
        message: '当前环境没有可用 TTY，无法使用交互式选择；请改用 mihomoctl service start。'
      }
    });
    expect(selectCalls).toBe(0);
  });
});
