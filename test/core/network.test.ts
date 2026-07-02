import { describe, expect, test } from 'vitest';
import type { FetchPort, FetchResponse } from '../../src/core/dependencies.js';
import { checkGoogleReachability, checkOpenAiReachability, readIpInfoCountry } from '../../src/core/network.js';

function createResponse(options: {
  status: number;
  payload?: unknown;
  jsonError?: Error;
}): FetchResponse {
  return {
    ok: options.status >= 200 && options.status < 300,
    status: options.status,
    headers: {
      get: () => null
    },
    text: async () => '',
    json: async () => {
      if (options.jsonError !== undefined) {
        throw options.jsonError;
      }

      return options.payload;
    }
  };
}

describe('网络只读检查', () => {
  test('ipinfo 从 country 字段读取出口国家', async () => {
    const urls: string[] = [];
    const fetch: FetchPort = {
      fetch: async (url) => {
        urls.push(String(url));
        return createResponse({
          status: 200,
          payload: {
            country: 'JP'
          }
        });
      }
    };

    const result = await readIpInfoCountry(fetch);

    expect(urls).toEqual(['https://ipinfo.io/json']);
    expect(result).toEqual({
      reachable: true,
      status: 200,
      country: 'JP'
    });
  });

  test('OpenAI 返回 401 时仍视为可达', async () => {
    const fetch: FetchPort = {
      fetch: async () => createResponse({ status: 401 })
    };

    await expect(checkOpenAiReachability(fetch)).resolves.toEqual({
      reachable: true,
      status: 401
    });
  });

  test('Google 返回 3xx 时视为可达', async () => {
    const fetch: FetchPort = {
      fetch: async () => createResponse({ status: 302 })
    };

    await expect(checkGoogleReachability(fetch)).resolves.toEqual({
      reachable: true,
      status: 302
    });
  });

  test('fetch 抛错时返回不可达且不抛出', async () => {
    const fetch: FetchPort = {
      fetch: async () => {
        throw new Error('network down');
      }
    };

    await expect(checkGoogleReachability(fetch)).resolves.toEqual({
      reachable: false
    });
  });

  test('ipinfo JSON 异常时保留可达状态并返回未知国家', async () => {
    const fetch: FetchPort = {
      fetch: async () => createResponse({
        status: 200,
        jsonError: new Error('bad json')
      })
    };

    await expect(readIpInfoCountry(fetch)).resolves.toEqual({
      reachable: true,
      status: 200
    });
  });
});
