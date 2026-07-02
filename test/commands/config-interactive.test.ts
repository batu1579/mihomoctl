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
  PromptSearchOptions,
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
  readonly activeKind: 'file' | 'symlink' | 'other';
  readonly operations: string[];
  readonly activeYaml?: string;
  readonly profileNames?: readonly string[];
}

interface CapturedSearch<T> {
  readonly message: string;
  readonly source: (term: string) => Promise<readonly PromptChoice<T>[]> | readonly PromptChoice<T>[];
  readonly options: PromptSearchOptions | undefined;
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
  const profileNames = options.profileNames ?? ['korea.yaml'];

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
    readdir: async () => profileNames,
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({
          file: options.activeKind === 'file',
          symlink: options.activeKind === 'symlink'
        });
      }

      return stat({ file: profileNames.some((name) => path === `${profilesDir}/${name}`) });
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
  readonly selectError?: Error;
  readonly searchError?: Error;
  readonly searches?: CapturedSearch<string>[];
  readonly selectedProfile?: string;
} = {}): PromptPort {
  return {
    select: async <T>() => {
      if (options.selectError !== undefined) {
        throw options.selectError;
      }

      return (options.selectedAction ?? 'list') as T;
    },
    search: async <T>(
      message: string,
      source: (term: string) => Promise<readonly PromptChoice<T>[]> | readonly PromptChoice<T>[],
      searchOptions?: PromptSearchOptions
    ) => {
      if (options.searchError !== undefined) {
        throw options.searchError;
      }

      options.searches?.push({
        message,
        source: source as CapturedSearch<string>['source'],
        options: searchOptions
      });
      await source('');
      return (options.selectedProfile ?? 'korea.yaml') as T;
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
  readonly activeKind: 'file' | 'symlink' | 'other';
  readonly tty?: { readonly stdin: boolean; readonly stdout: boolean };
  readonly prompt?: PromptPort;
  readonly listConfig?: (commandOptions: ConfigCommandOptions) => Promise<void>;
  readonly profileNames?: readonly string[];
  readonly useConfig?: (fileName: string, commandOptions: ConfigCommandOptions) => Promise<void>;
}): ConfigInteractiveDependencies {
  return {
    fs: createInteractiveFs({
      activeKind: options.activeKind,
      operations: options.operations,
      profileNames: options.profileNames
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
    useConfig: options.useConfig,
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

  test('菜单 select 抛错时返回 COMMAND_FAILED Result', async () => {
    const output = createOutput();
    const operations: string[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'symlink',
      prompt: createPrompt({
        selectError: new Error('prompt closed')
      })
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '选择 config 操作失败：prompt closed'
      }
    });
    expect(operations).toEqual([]);
  });

  test('profile search 抛错时返回 COMMAND_FAILED Result', async () => {
    const output = createOutput();
    const operations: string[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'symlink',
      prompt: createPrompt({
        selectedAction: 'use',
        searchError: new Error('search closed')
      }),
      profileNames: ['korea.yaml', 'japan.yaml']
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '选择 profile 失败：search closed'
      }
    });
    expect(operations).toEqual([]);
  });

  test('use 菜单使用完整候选 source 过滤且 pageSize 只控制可见窗口', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const searches: CapturedSearch<string>[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'symlink',
      prompt: createPrompt({
        selectedAction: 'use',
        selectedProfile: 'profile-16.yaml',
        searches
      }),
      profileNames: Array.from({ length: 16 }, (_value, index) => `profile-${index + 1}.yaml`),
      useConfig: async (fileName: string, commandOptions: ConfigCommandOptions) => {
        operations.push(`use ${fileName} ${commandOptions.dir ?? 'default'}`);
      }
    }), { dir: profilesDir });

    expect(result).toEqual({ ok: true, value: undefined });
    expect(searches).toHaveLength(1);
    expect(searches[0]?.message).toBe('选择要启用的 profile');
    expect(searches[0]?.options?.pageSize).toBe(12);
    expect(searches[0]?.options?.pageSize).toBeGreaterThanOrEqual(10);
    expect(searches[0]?.options?.pageSize).toBeLessThanOrEqual(15);

    const allChoices = await searches[0]?.source('');
    const filteredChoices = await searches[0]?.source('16');
    const allChoiceValues = allChoices?.map((choice) => choice.value) ?? [];
    expect(allChoiceValues).toHaveLength(16);
    expect(allChoiceValues).toContain('profile-16.yaml');
    expect(filteredChoices?.map((choice) => choice.value)).toEqual(['profile-16.yaml']);
    expect(operations).toEqual(['use profile-16.yaml /etc/mihomo/profiles']);
  });

  test('active config 既不是普通文件也不是 symlink 时返回 COMMAND_FAILED', async () => {
    const output = createOutput();
    const operations: string[] = [];

    const result = await handleConfigInteractive(createDeps({
      output,
      operations,
      activeKind: 'other'
    }));

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'COMMAND_FAILED',
        message: '/etc/mihomo/config.yaml 不是普通文件或 symlink'
      }
    });
    expect(operations).toEqual([]);
  });
});
