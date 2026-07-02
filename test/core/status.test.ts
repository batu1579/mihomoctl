import { describe, expect, test } from 'vitest';
import type { FetchPort, FetchResponse, FileStat, ProcessPort } from '../../src/core/dependencies.js';
import { buildStatusReport, type StatusDependencies } from '../../src/core/status.js';

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';

function stat(options: { file?: boolean; symlink?: boolean }): FileStat {
  return {
    isFile: () => options.file ?? false,
    isDirectory: () => false,
    isSymbolicLink: () => options.symlink ?? false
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
    json: async () => options.payload
  };
}

function createDeps(options?: {
  process?: ProcessPort;
  fetch?: FetchPort;
  activeConfigIsSymlink?: boolean;
}): StatusDependencies {
  const process = options?.process ?? {
    execFile: async (command, args) => {
      if (command === 'systemctl' && args[0] === 'is-enabled') {
        return { exitCode: 0, stdout: 'enabled\n', stderr: '' };
      }

      if (command === 'systemctl' && args[0] === 'is-active') {
        return { exitCode: 0, stdout: 'active\n', stderr: '' };
      }

      if (command === 'ss') {
        return {
          exitCode: 0,
          stdout: [
            'LISTEN 0 4096 127.0.0.1:7890 0.0.0.0:*',
            'LISTEN 0 4096 [::]:9090 [::]:*'
          ].join('\n'),
          stderr: ''
        };
      }

      return { exitCode: 1, stdout: '', stderr: `unexpected ${command}` };
    }
  };

  const fetch = options?.fetch ?? {
    fetch: async (url) => {
      switch (String(url)) {
        case 'http://127.0.0.1:9090/proxies':
          return createResponse({
            status: 200,
            payload: {
              proxies: {
                '🚀 节点选择': {
                  now: '香港 01'
                }
              }
            }
          });
        case 'https://ipinfo.io/json':
          return createResponse({
            status: 200,
            payload: {
              country: 'HK'
            }
          });
        case 'https://api.openai.com/v1/models':
          return createResponse({ status: 401 });
        case 'https://www.google.com':
          return createResponse({ status: 204 });
      }

      return createResponse({ status: 404 });
    }
  };

  return {
    process,
    fetch,
    fs: {
      readdir: async () => ['hk.yaml', 'readme.txt'],
      realpath: async (path) => path === activeConfigPath ? `${profilesDir}/hk.yaml` : path,
      lstat: async (path) => {
        if (path === activeConfigPath) {
          return stat({ symlink: options?.activeConfigIsSymlink ?? true });
        }

        return stat({ file: path === `${profilesDir}/hk.yaml` });
      }
    }
  };
}

describe('状态报告汇总', () => {
  test('汇总服务端口配置 API 和网络状态', async () => {
    const report = await buildStatusReport(createDeps());

    expect(report.service).toMatchObject({
      state: 'known',
      value: {
        enabled: true,
        active: true,
        enabledState: 'enabled',
        activeState: 'active'
      }
    });
    expect(report.ports).toEqual({
      state: 'known',
      value: {
        7890: true,
        7891: false,
        9090: true
      }
    });
    expect(report.profile).toEqual({
      state: 'known',
      value: {
        activeProfilePath: `${profilesDir}/hk.yaml`,
        activeProfileInProfilesDir: true
      }
    });
    expect(report.proxy).toEqual({
      state: 'known',
      value: {
        group: '🚀 节点选择',
        current: '香港 01'
      }
    });
    expect(report.network).toEqual({
      ipinfo: {
        reachable: true,
        status: 200,
        country: 'HK'
      },
      openai: {
        reachable: true,
        status: 401
      },
      google: {
        reachable: true,
        status: 204
      }
    });
  });

  test('部分检查失败时返回未知或不可达状态', async () => {
    const process: ProcessPort = {
      execFile: async (command) => {
        if (command === 'ss') {
          throw new Error('ss missing');
        }

        return {
          exitCode: 1,
          stdout: '',
          stderr: 'systemctl unavailable'
        };
      }
    };
    const fetch: FetchPort = {
      fetch: async (url) => {
        if (String(url) === 'https://ipinfo.io/json') {
          return createResponse({
            status: 200,
            payload: {
              country: 123
            }
          });
        }

        throw new Error('network down');
      }
    };

    const report = await buildStatusReport(createDeps({
      process,
      fetch,
      activeConfigIsSymlink: false
    }));

    expect(report.service.state).toBe('unknown');
    expect(report.ports.state).toBe('unknown');
    expect(report.profile.state).toBe('unknown');
    expect(report.proxy.state).toBe('unknown');
    expect(report.network.ipinfo).toEqual({
      reachable: true,
      status: 200
    });
    expect(report.network.openai).toEqual({
      reachable: false
    });
    expect(report.network.google).toEqual({
      reachable: false
    });
  });

  test('mihomo API 和网络检查超时时降级且不阻塞状态报告', async () => {
    const fetch: FetchPort = {
      fetch: async () => new Promise<FetchResponse>(() => undefined)
    };

    const report = await buildStatusReport({
      ...createDeps({ fetch }),
      checkTimeoutMs: 1
    });

    expect(report.proxy.state).toBe('unknown');
    expect(report.network).toEqual({
      ipinfo: {
        reachable: false
      },
      openai: {
        reachable: false
      },
      google: {
        reachable: false
      }
    });
  });
});
