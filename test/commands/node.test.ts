import { describe, expect, test } from 'vitest';
import {
  handleNodeCommand,
  handleNodeList,
  handleNodeUse
} from '../../src/commands/node.js';
import type {
  FetchPort,
  FetchRequestOptions,
  FetchResponse,
  OutputPort,
  PromptChoice,
  PromptPort
} from '../../src/core/dependencies.js';
import { DEFAULT_PROXY_GROUP } from '../../src/core/mihomo-api.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
}

interface CapturedRequest {
  readonly url: string;
  readonly options: FetchRequestOptions | undefined;
}

interface CapturedSearch<T> {
  readonly message: string;
  readonly source: (term: string) => Promise<readonly PromptChoice<T>[]> | readonly PromptChoice<T>[];
}

function createOutput(): CapturedOutput {
  const infoLines: string[] = [];
  const warnLines: string[] = [];
  const errorLines: string[] = [];
  const writes: string[] = [];

  return {
    infoLines,
    warnLines,
    errorLines,
    writes,
    info: (message: string) => {
      infoLines.push(message);
    },
    warn: (message: string) => {
      warnLines.push(message);
    },
    error: (message: string) => {
      errorLines.push(message);
    },
    write: (message: string) => {
      writes.push(message);
    }
  };
}

function createResponse(options: {
  status: number;
  payload?: unknown;
}): FetchResponse {
  return {
    ok: options.status >= 200 && options.status < 300,
    status: options.status,
    headers: {
      get: () => null
    },
    text: async () => '',
    json: async () => options.payload ?? {}
  };
}

function createProxyPayload(): unknown {
  return createProxyPayloadWithNodes([
    '香港 01',
    '日本 02',
    '新加坡 03',
    '日本 04',
    '美国 05',
    'HK 01'
  ]);
}

function createProxyPayloadWithNodes(nodes: readonly string[], current = '香港 01'): unknown {
  return {
    proxies: {
      [DEFAULT_PROXY_GROUP]: {
        now: current,
        all: nodes
      }
    }
  };
}

function createFetch(
  status = 200,
  payload: unknown = createProxyPayload(),
): {
  readonly fetch: FetchPort;
  readonly requests: readonly CapturedRequest[];
} {
  const requests: CapturedRequest[] = [];
  const fetch: FetchPort = {
    fetch: async (url, options) => {
      requests.push({ url: String(url), options });
      return createResponse({
        status,
        payload
      });
    }
  };

  return {
    fetch,
    requests
  };
}

function createFetchSequence(responses: readonly FetchResponse[]): {
  readonly fetch: FetchPort;
  readonly requests: readonly CapturedRequest[];
} {
  const requests: CapturedRequest[] = [];
  let index = 0;
  const fetch: FetchPort = {
    fetch: async (url, options) => {
      requests.push({ url: String(url), options });
      const response = responses[index];
      index += 1;

      if (response === undefined) {
        throw new Error('缺少 fake fetch response');
      }

      return response;
    }
  };

  return {
    fetch,
    requests
  };
}

function createPrompt(selected: string): PromptPort {
  return {
    select: async <T>() => selected as T,
    search: async <T>() => selected as T,
    confirm: async () => true
  };
}

function createCapturingPrompt(selected: string, searches: CapturedSearch<string>[]): PromptPort {
  return {
    select: async <T>() => selected as T,
    search: async <T>(message: string, source: CapturedSearch<T>['source']) => {
      searches.push({
        message,
        source: source as CapturedSearch<string>['source']
      });
      return selected as T;
    },
    confirm: async () => true
  };
}

describe('node command', () => {
  test('node list 输出全部节点并标记当前节点', async () => {
    const output = createOutput();
    const { fetch } = createFetch();

    await handleNodeList({
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('香港 01')
    });

    const text = output.infoLines.join('\n');
    expect(text).toContain(`策略组：${DEFAULT_PROXY_GROUP}`);
    expect(text).toContain('当前节点：香港 01');
    expect(text).toContain('* 香港 01（当前）');
    expect(text).toContain('  日本 02');
    expect(text).toContain('  新加坡 03');
  });

  test('node list keyword 使用包含式过滤', async () => {
    const output = createOutput();
    const { fetch } = createFetch();

    await handleNodeList({
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('香港 01')
    }, '日本');

    const text = output.infoLines.join('\n');
    expect(text).toContain('日本 02');
    expect(text).toContain('日本 04');
    expect(text).not.toContain('香港 01（当前）');
    expect(text).not.toContain('新加坡 03');
  });

  test('node list keyword 使用大小写不敏感包含式过滤', async () => {
    const output = createOutput();
    const { fetch } = createFetch();

    await handleNodeList({
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('香港 01')
    }, 'hk');

    const text = output.infoLines.join('\n');
    expect(text).toContain('HK 01');
    expect(text).not.toContain('香港 01（当前）');
    expect(text).not.toContain('日本 02');
  });

  test('node use 先校验存在再切换指定节点', async () => {
    const output = createOutput();
    const { fetch, requests } = createFetch();
    let statusCalls = 0;

    await handleNodeUse({
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('日本 02'),
      showStatus: async () => {
        statusCalls += 1;
      }
    }, '日本 02');

    expect(requests).toHaveLength(2);
    expect(requests[0]?.url).toBe('http://127.0.0.1:9090/proxies');
    expect(requests[1]?.url).toBe(`http://127.0.0.1:9090/proxies/${encodeURIComponent(DEFAULT_PROXY_GROUP)}`);
    expect(requests[1]?.options?.method).toBe('PUT');
    expect(requests[1]?.options?.body).toBe(JSON.stringify({ name: '日本 02' }));
    expect(output.infoLines.join('\n')).toContain(`已将 ${DEFAULT_PROXY_GROUP} 切换到 日本 02`);
    expect(statusCalls).toBe(1);
  });

  test('node use 遇到不存在节点时输出 NOT_FOUND 错误', async () => {
    const output = createOutput();
    const { fetch, requests } = createFetch();
    let statusCalls = 0;

    await expect(handleNodeUse({
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('不存在节点'),
      showStatus: async () => {
        statusCalls += 1;
      }
    }, '不存在节点')).rejects.toMatchObject({ exitCode: 1 });

    expect(requests).toHaveLength(1);
    const text = output.errorLines.join('\n');
    expect(text).toContain('NOT_FOUND');
    expect(text).toContain('不存在节点');
    expect(statusCalls).toBe(0);
  });

  test('node use 切换失败时不执行 status 回调', async () => {
    const output = createOutput();
    const { fetch, requests } = createFetchSequence([
      createResponse({
        status: 200,
        payload: createProxyPayload()
      }),
      createResponse({
        status: 500,
        payload: {}
      })
    ]);
    let statusCalls = 0;

    await expect(handleNodeUse({
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('日本 02'),
      showStatus: async () => {
        statusCalls += 1;
      }
    }, '日本 02')).rejects.toMatchObject({ exitCode: 1 });

    expect(requests).toHaveLength(2);
    expect(output.errorLines.join('\n')).toContain('COMMAND_FAILED');
    expect(statusCalls).toBe(0);
  });

  test('node 无 TTY 时提示纯 CLI 替代命令', async () => {
    const output = createOutput();
    const { fetch } = createFetch();

    await expect(handleNodeCommand({
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt('日本 02')
    })).rejects.toMatchObject({ exitCode: 1 });

    const text = output.errorLines.join('\n');
    expect(text).toContain('TTY_REQUIRED');
    expect(text).toContain('mihomoctl node list [关键词]');
    expect(text).toContain('mihomoctl node use <节点名>');
  });

  test('node 有 TTY 时搜索源返回完整过滤结果', async () => {
    const output = createOutput();
    const searches: CapturedSearch<string>[] = [];
    const nodes = Array.from({ length: 16 }, (_, index) => `HK ${String(index + 1).padStart(2, '0')}`);
    const { fetch, requests } = createFetch(200, createProxyPayloadWithNodes([
      ...nodes,
      '日本 02'
    ], 'HK 01'));
    let statusCalls = 0;

    await handleNodeCommand({
      fetch,
      output,
      tty: { stdin: true, stdout: true },
      prompt: createCapturingPrompt('HK 02', searches),
      showStatus: async () => {
        statusCalls += 1;
      }
    });

    expect(searches).toHaveLength(1);
    const choices = await searches[0]?.source('hk');
    expect(choices?.map((choice) => choice.value)).toEqual(nodes);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.options?.body).toBe(JSON.stringify({ name: 'HK 02' }));
    expect(statusCalls).toBe(1);
  });
});
