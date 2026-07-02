import { describe, expect, test } from 'vitest';
import { createProgram } from '../../src/cli.js';
import {
  handleConfigInteractive,
  type ConfigCommandOptions,
  type ConfigInteractiveDependencies
} from '../../src/commands/config.js';
import type {
  ClockPort,
  FetchPort,
  FetchResponse,
  FileStat,
  OutputPort,
  ProcessPort,
  PromptChoice,
  PromptPort
} from '../../src/core/dependencies.js';
import { ok, type Result } from '../../src/core/result.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
}

interface InteractiveFsOptions {
  readonly activeKind: 'file' | 'symlink';
  readonly operations: string[];
  readonly activeYaml?: string;
}

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';
const ttyRequiredMessage = '当前环境没有可用 TTY，无法使用交互式配置管理；请改用 mihomoctl config list/use/add/delete/rename。';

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

function stat(options: { readonly file?: boolean; readonly symlink?: boolean }): FileStat {
  return {
    isFile: () => options.file ?? false,
    isDirectory: () => false,
    isSymbolicLink: () => options.symlink ?? false
  };
}

function createInteractiveFs(options: InteractiveFsOptions): ConfigInteractiveDependencies['fs'] {
  const written = new Map<string, string>();

  return {
    readFile: async (path: string) => {
      options.operations.push(`read ${path}`);
      return written.get(path) ?? options.activeYaml ?? 'proxies: []\n';
    },
    writeFile: async (path: string, data: string) => {
      options.operations.push(`write ${path}`);
      written.set(path, data);
    },
    copyFile: async (source: string, destination: string) => {
      options.operations.push(`backup ${source} ${destination}`);
    },
    link: async () => undefined,
    rename: async (source: string, destination: string) => {
      options.operations.push(`rename ${source} ${destination}`);
    },
    rm: async () => undefined,
    mkdir: async () => undefined,
    readdir: async () => ['korea.yaml'],
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({
          file: options.activeKind === 'file',
          symlink: options.activeKind === 'symlink'
        });
      }

      return stat({ file: path === `${profilesDir}/korea.yaml` });
    },
    stat: async () => stat({ file: true }),
    readlink: async () => `${profilesDir}/korea.yaml`,
    symlink: async (target: string, path: string) => {
      options.operations.push(`symlink ${target} ${path}`);
    },
    realpath: async (path: string) => path,
    mkdtemp: async () => '/tmp/mihomoctl-validate'
  };
}

function createPrompt(options: {
  readonly selectedAction?: string;
  readonly confirmed?: boolean;
} = {}): PromptPort {
  return {
    select: async <T>() => (options.selectedAction ?? 'list') as T,
    search: async <T>(_message: string, source: (term: string) => Promise<readonly PromptChoice<T>[]> | readonly PromptChoice<T>[]) => {
      await source('');
      return 'korea.yaml' as T;
    },
    confirm: async () => options.confirmed ?? true
  };
}

function createFetch(): FetchPort {
  return {
    fetch: async () => createResponse()
  };
}

function createResponse(): FetchResponse {
  return {
    ok: true,
    status: 200,
    headers: {
      get: () => null
    },
    text: async () => 'proxies: []\n',
    json: async (): Promise<unknown> => null
  };
}

function createProcess(): ProcessPort {
  return {
    execFile: async () => ({ exitCode: 0, stdout: '', stderr: '' })
  };
}

function fixedClock(): ClockPort {
  return {
    now: () => new Date('2026-07-02T00:00:00.000Z')
  };
}

function createDeps(options: {
  readonly output: OutputPort;
  readonly operations: string[];
  readonly activeKind: 'file' | 'symlink';
  readonly tty?: { readonly stdin: boolean; readonly stdout: boolean };
  readonly prompt?: PromptPort;
  readonly listConfig?: (commandOptions: ConfigCommandOptions) => Promise<void>;
}): ConfigInteractiveDependencies {
  return {
    fs: createInteractiveFs({
      activeKind: options.activeKind,
      operations: options.operations
    }),
    process: createProcess(),
    clock: fixedClock(),
    output: options.output,
    tty: options.tty ?? { stdin: true, stdout: true },
    prompt: options.prompt ?? createPrompt(),
    validateConfig: async (yamlText: string, targetProfilePath: string): Promise<Result<void>> => {
      options.operations.push(`validate ${targetProfilePath} ${yamlText.includes('external-controller: 127.0.0.1:9090')}`);
      return ok(undefined);
    },
    replaceSymlink: async ({ activeConfigPath: source, targetProfilePath }) => {
      options.operations.push(`replace ${source} ${targetProfilePath}`);
    },
    restartService: async () => {
      options.operations.push('restart');
    },
    showStatus: async () => {
      options.operations.push('status');
    },
    listConfig: options.listConfig,
    fetch: createFetch()
  };
}

describe('config interactive command', () => {
  test('无 TTY 时返回精确错误结果', async () => {
    const output = createOutput();
    const operations: string[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'symlink',
      tty: { stdin: false, stdout: false }
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TTY_REQUIRED',
        message: ttyRequiredMessage
      }
    });
    expect(operations).toEqual([]);
    expect(output.errorLines).toEqual([]);
  });

  test('裸 config 非 TTY CLI 输出提示并返回失败退出码', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const program = createProgram({
      fs: createInteractiveFs({ activeKind: 'symlink', operations }),
      process: createProcess(),
      fetch: createFetch(),
      clock: fixedClock(),
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt()
    });

    await expect(program.parseAsync(['node', 'mihomoctl', 'config'], { from: 'node' }))
      .rejects.toMatchObject({ exitCode: 1 });

    expect(output.errorLines).toEqual([ttyRequiredMessage]);
    expect(operations).toEqual([]);
  });

  test('active config 是普通文件时确认迁移后执行完整顺序', async () => {
    const output = createOutput();
    const operations: string[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'file',
      prompt: createPrompt({ confirmed: true })
    }));

    expect(result).toEqual({ ok: true, value: undefined });
    expect(operations).toEqual([
      'backup /etc/mihomo/config.yaml /etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak',
      'read /etc/mihomo/config.yaml',
      'write /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'validate /etc/mihomo/profiles/imported-20260702000000000.yaml true',
      'replace /etc/mihomo/config.yaml /etc/mihomo/profiles/imported-20260702000000000.yaml',
      'restart',
      'status'
    ]);
    expect(output.infoLines.join('\n')).toContain('迁移计划');
    expect(output.infoLines.join('\n')).toContain('/etc/mihomo/config.yaml.mihomoctl-20260702000000000.bak');
  });

  test('用户取消迁移时不执行写入动作', async () => {
    const output = createOutput();
    const operations: string[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'file',
      prompt: createPrompt({ confirmed: false })
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '已取消配置迁移，未修改任何文件。'
      }
    });
    expect(operations).toEqual([]);
  });

  test('active config 是 symlink 时菜单 list 调用列表处理器', async () => {
    const output = createOutput();
    const operations: string[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'symlink',
      prompt: createPrompt({ selectedAction: 'list' }),
      listConfig: async (commandOptions: ConfigCommandOptions) => {
        operations.push(`list ${commandOptions.dir ?? 'default'}`);
      }
    }), { dir: profilesDir });

    expect(result).toEqual({ ok: true, value: undefined });
    expect(operations).toEqual(['list /etc/mihomo/profiles']);
  });
});
