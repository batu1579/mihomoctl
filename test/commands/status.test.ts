import { describe, expect, test } from 'vitest';
import { createProgram } from '../../src/cli.js';
import type {
  FetchPort,
  FetchResponse,
  FileStat,
  OutputPort,
  ProcessPort,
  PromptPort
} from '../../src/core/dependencies.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly errorLines: readonly string[];
}

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';

function createOutput(): CapturedOutput {
  const infoLines: string[] = [];
  const errorLines: string[] = [];

  return {
    infoLines,
    errorLines,
    info: (message: string) => {
      infoLines.push(message);
    },
    warn: () => undefined,
    error: (message: string) => {
      errorLines.push(message);
    },
    write: (message: string) => {
      infoLines.push(message);
    }
  };
}

function createPrompt(): PromptPort {
  return {
    select: async <T>() => 'status' as T,
    search: async <T>() => 'status' as T,
    confirm: async () => true
  };
}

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

describe('status command', () => {
  test('顶层 status 输出中文状态摘要', async () => {
    const output = createOutput();
    const process: ProcessPort = {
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
            stdout: 'LISTEN 0 4096 127.0.0.1:7890 0.0.0.0:*\nLISTEN 0 4096 [::]:9090 [::]:*\n',
            stderr: ''
          };
        }

        return { exitCode: 1, stdout: '', stderr: 'unexpected command' };
      }
    };
    const fetch: FetchPort = {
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
            return createResponse({ status: 200 });
        }

        return createResponse({ status: 404 });
      }
    };
    const program = createProgram({
      process,
      fetch,
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt(),
      fs: {
        readdir: async () => ['hk.yaml'],
        realpath: async (path) => path === activeConfigPath ? `${profilesDir}/hk.yaml` : path,
        lstat: async (path) => {
          if (path === activeConfigPath) {
            return stat({ symlink: true });
          }

          return stat({ file: path === `${profilesDir}/hk.yaml` });
        }
      }
    });

    await program.parseAsync(['node', 'mihomoctl', 'status'], { from: 'node' });

    const text = output.infoLines.join('\n');
    expect(text).toContain('mihomo 状态摘要');
    expect(text).toContain('服务：已启用（enabled），运行中（active）');
    expect(text).toContain('端口：7890 监听，7891 未监听，9090 监听');
    expect(text).toContain('当前配置：/etc/mihomo/profiles/hk.yaml（profiles 目录内）');
    expect(text).toContain('策略组：🚀 节点选择');
    expect(text).toContain('当前节点：香港 01');
    expect(text).toContain('出口国家：HK');
    expect(text).toContain('OpenAI/Codex：可达');
    expect(text).toContain('Google：可达');
    expect(output.errorLines).toEqual([]);
  });
});
