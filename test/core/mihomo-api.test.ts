import { describe, expect, test } from 'vitest';
import type { FetchPort, FetchRequestOptions, FetchResponse } from '../../src/core/dependencies.js';
import {
  DEFAULT_PROXY_GROUP,
  listSelectableNodes,
  switchNode
} from '../../src/core/mihomo-api.js';

interface CapturedRequest {
  readonly url: string;
  readonly options: FetchRequestOptions | undefined;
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
  return {
    proxies: {
      [DEFAULT_PROXY_GROUP]: {
        type: 'Selector',
        now: '香港 01',
        all: [
          '香港 01',
          '日本 02',
          '新加坡 03'
        ]
      }
    }
  };
}

describe('mihomo API 节点管理', () => {
  test('提取默认策略组的当前节点和候选节点', async () => {
    const requests: CapturedRequest[] = [];
    const fetch: FetchPort = {
      fetch: async (url, options) => {
        requests.push({ url: String(url), options });
        return createResponse({
          status: 200,
          payload: createProxyPayload()
        });
      }
    };

    const result = await listSelectableNodes(fetch);

    expect(requests).toEqual([
      {
        url: 'http://127.0.0.1:9090/proxies',
        options: undefined
      }
    ]);
    expect(result).toEqual({
      ok: true,
      value: {
        group: DEFAULT_PROXY_GROUP,
        current: '香港 01',
        nodes: [
          '香港 01',
          '日本 02',
          '新加坡 03'
        ]
      }
    });
  });

  test('返回的候选节点不复用 mihomo JSON 数组引用', async () => {
    const sourceNodes = [
      '香港 01',
      '日本 02'
    ];
    const payload: unknown = {
      proxies: {
        [DEFAULT_PROXY_GROUP]: {
          type: 'Selector',
          now: '香港 01',
          all: sourceNodes
        }
      }
    };
    const fetch: FetchPort = {
      fetch: async () => createResponse({
        status: 200,
        payload
      })
    };

    const result = await listSelectableNodes(fetch);
    sourceNodes.push('新加坡 03');

    expect(result).toEqual({
      ok: true,
      value: {
        group: DEFAULT_PROXY_GROUP,
        current: '香港 01',
        nodes: [
          '香港 01',
          '日本 02'
        ]
      }
    });
  });

  test('切换节点时发送编码后的策略组路径和 JSON 请求体', async () => {
    const requests: CapturedRequest[] = [];
    const fetch: FetchPort = {
      fetch: async (url, options) => {
        requests.push({ url: String(url), options });
        return createResponse({ status: 204 });
      }
    };

    const result = await switchNode({
      fetch,
      group: DEFAULT_PROXY_GROUP,
      node: '日本 02'
    });

    expect(result).toEqual({
      ok: true,
      value: undefined
    });
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request?.url).toBe(`http://127.0.0.1:9090/proxies/${encodeURIComponent(DEFAULT_PROXY_GROUP)}`);
    expect(request?.options?.method).toBe('PUT');
    expect(request?.options?.body).toBe(JSON.stringify({ name: '日本 02' }));
    expect(request?.options?.headers).toMatchObject({
      'content-type': 'application/json'
    });
  });

  test('结构不符时返回校验错误', async () => {
    const fetch: FetchPort = {
      fetch: async () => createResponse({
        status: 200,
        payload: {
          proxies: {
            [DEFAULT_PROXY_GROUP]: {
              now: '香港 01',
              all: ['香港 01', 42]
            }
          }
        }
      })
    };

    const result = await listSelectableNodes(fetch);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED'
      }
    });
  });

  test('HTTP 非成功状态返回命令错误', async () => {
    const fetch: FetchPort = {
      fetch: async () => createResponse({
        status: 503,
        payload: {}
      })
    };

    const listResult = await listSelectableNodes(fetch);
    const switchResult = await switchNode({
      fetch,
      group: DEFAULT_PROXY_GROUP,
      node: '香港 01'
    });

    expect(listResult).toMatchObject({
      ok: false,
      error: {
        code: 'COMMAND_FAILED'
      }
    });
    expect(switchResult).toMatchObject({
      ok: false,
      error: {
        code: 'COMMAND_FAILED'
      }
    });
  });

  test('fetch 抛错时返回命令错误', async () => {
    const fetch: FetchPort = {
      fetch: async () => {
        throw new Error('connection refused');
      }
    };

    const listResult = await listSelectableNodes(fetch);
    const switchResult = await switchNode({
      fetch,
      group: DEFAULT_PROXY_GROUP,
      node: '香港 01'
    });

    expect(listResult).toMatchObject({
      ok: false,
      error: {
        code: 'COMMAND_FAILED'
      }
    });
    expect(switchResult).toMatchObject({
      ok: false,
      error: {
        code: 'COMMAND_FAILED'
      }
    });
  });
});
