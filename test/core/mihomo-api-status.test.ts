import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import type { FetchPort, FetchResponse } from '../../src/core/dependencies.js';
import { DEFAULT_PROXY_GROUP, getCurrentProxySelection } from '../../src/core/mihomo-api.js';

function createResponse(options: {
  status: number;
  payload: unknown;
}): FetchResponse {
  return {
    ok: options.status >= 200 && options.status < 300,
    status: options.status,
    headers: {
      get: () => null
    },
    text: async () => '',
    json: async () => options.payload
  };
}

describe('mihomo API 当前节点读取', () => {
  test('读取默认策略组的当前节点', async () => {
    const payload = JSON.parse(
      await readFile(new URL('../fixtures/mihomo-api/proxies.json', import.meta.url), 'utf8')
    ) as unknown;
    const urls: string[] = [];
    const fetch: FetchPort = {
      fetch: async (url) => {
        urls.push(String(url));
        return createResponse({
          status: 200,
          payload
        });
      }
    };

    const result = await getCurrentProxySelection(fetch);

    expect(urls).toEqual(['http://127.0.0.1:9090/proxies']);
    expect(result).toEqual({
      ok: true,
      value: {
        group: DEFAULT_PROXY_GROUP,
        current: '香港 01'
      }
    });
  });

  test('结构不符时返回校验错误且不抛出', async () => {
    const fetch: FetchPort = {
      fetch: async () => createResponse({
        status: 200,
        payload: {
          proxies: {}
        }
      })
    };

    const result = await getCurrentProxySelection(fetch);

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

    const result = await getCurrentProxySelection(fetch);

    expect(result).toMatchObject({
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

    const result = await getCurrentProxySelection(fetch);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'COMMAND_FAILED'
      }
    });
  });
});
