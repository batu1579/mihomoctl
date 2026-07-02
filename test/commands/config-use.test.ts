import { describe, expect, test } from 'vitest';
import { createProgram } from '../../src/cli.js';
import { handleConfigUse } from '../../src/commands/config.js';
import type {
  ClockPort,
  FetchPort,
  FetchResponse,
  FileStat,
  OutputPort,
  ProcessPort,
  PromptPort
} from '../../src/core/dependencies.js';
import { err, ok, type Result } from '../../src/core/result.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
}

interface UseFsOptions {
  readonly existingFiles: ReadonlySet<string>;
  readonly yamlByPath?: ReadonlyMap<string, string>;
  readonly operations?: string[];
  readonly activeConfigIsSymlink?: boolean;
}

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';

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

function stat(options: { file?: boolean; symlink?: boolean }): FileStat {
  return {
    isFile: () => options.file ?? false,
    isDirectory: () => false,
    isSymbolicLink: () => options.symlink ?? false
  };
}

function createUseFs(options: UseFsOptions) {
  const yamlByPath = options.yamlByPath ?? new Map<string, string>();
  const operations = options.operations;

  return {
    readFile: async (path: string) => yamlByPath.get(path) ?? 'mode: rule\n',
    writeFile: async () => undefined,
    copyFile: async () => undefined,
    rename: async (source: string, destination: string) => {
      operations?.push(`rename ${source} ${destination}`);
    },
    rm: async () => undefined,
    mkdir: async () => undefined,
    readdir: async () => ['korea.yaml'],
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({ symlink: options.activeConfigIsSymlink ?? true });
      }

      return stat({ file: options.existingFiles.has(path) });
    },
    stat: async (path: string) => stat({ file: options.existingFiles.has(path) }),
    readlink: async () => `${profilesDir}/korea.yaml`,
    symlink: async (target: string, path: string) => {
      operations?.push(`symlink ${target} ${path}`);
    },
    realpath: async (path: string) => path,
    mkdtemp: async () => '/tmp/mihomoctl-validate'
  };
}

function createProcess(): ProcessPort {
  return {
    execFile: async () => ({ exitCode: 0, stdout: '', stderr: '' })
  };
}

function createFetch(): FetchPort {
  return {
    fetch: async () => createResponse({ status: 200 })
  };
}

function createResponse(options: { status: number; payload?: unknown }): FetchResponse {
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

function createPrompt(): PromptPort {
  return {
    select: async <T>() => 'status' as T,
    search: async <T>() => 'status' as T,
    confirm: async () => true
  };
}

function fixedClock(): ClockPort {
  return {
    now: () => new Date('2026-07-02T00:00:00.000Z')
  };
}

describe('config use command', () => {
  test('按 validate symlink rename restart status 顺序切换 profile', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;

    await handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([targetPath]),
        yamlByPath: new Map([[targetPath, 'mode: rule\n']]),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async (yamlText: string, targetProfilePath: string): Promise<Result<void>> => {
        operations.push(`validate ${targetProfilePath} ${yamlText.trim()}`);
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml');

    expect(operations).toEqual([
      'validate /etc/mihomo/profiles/korea.yaml mode: rule',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'restart',
      'status'
    ]);
    expect(output.errorLines).toEqual([]);
  });

  test('active config 不是 symlink 时不执行切换流程', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;

    await expect(handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([targetPath]),
        activeConfigIsSymlink: false,
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml')).rejects.toMatchObject({ exitCode: 1, code: 'CONFIG_NOT_SYMLINK' });

    expect(operations).toEqual([]);
    expect(output.errorLines.join('\n')).toContain('CONFIG_NOT_SYMLINK');
    expect(output.errorLines.join('\n')).toContain('/etc/mihomo/config.yaml 必须是 symlink');
  });

  test('目标不存在时返回错误且不替换 symlink', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set(),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => ok(undefined),
      restartService: async () => {
        operations.push('restart');
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'missing.yaml')).rejects.toMatchObject({ exitCode: 1 });

    expect(output.errorLines.join('\n')).toContain('NOT_FOUND');
    expect(operations).toEqual([]);
  });

  test('目标不是普通文件时返回错误且不替换 symlink', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set(),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => ok(undefined)
    }, 'korea.yaml')).rejects.toMatchObject({ exitCode: 1 });

    expect(output.errorLines.join('\n')).toContain('NOT_FOUND');
    expect(operations).toEqual([]);
  });

  test('非法文件名返回错误且不做后续操作', async () => {
    for (const fileName of ['../x.yaml', '/etc/mihomo/profiles/korea.yaml', 'korea.txt']) {
      const output = createOutput();
      const operations: string[] = [];

      await expect(handleConfigUse({
        fs: createUseFs({
          existingFiles: new Set([`${profilesDir}/korea.yaml`]),
          operations
        }),
        process: createProcess(),
        clock: fixedClock(),
        output,
        validateConfig: async () => {
          operations.push('validate');
          return ok(undefined);
        },
        restartService: async () => {
          operations.push('restart');
        },
        showStatus: async () => {
          operations.push('status');
        }
      }, fileName)).rejects.toMatchObject({ exitCode: 1 });

      expect(output.errorLines.join('\n')).toContain('无效 profile 文件名');
      expect(operations).toEqual([]);
    }
  });

  test('校验失败时不替换不重启不显示 status', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([`${profilesDir}/korea.yaml`]),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return err('VALIDATION_FAILED', 'mihomo 配置校验失败: broken yaml');
      },
      restartService: async () => {
        operations.push('restart');
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml')).rejects.toMatchObject({ exitCode: 1, code: 'VALIDATION_FAILED' });

    expect(operations).toEqual(['validate']);
    expect(output.errorLines.join('\n')).toContain('VALIDATION_FAILED');
    expect(output.errorLines.join('\n')).toContain('broken yaml');
  });

  test('重启失败时输出错误且不显示 status', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([`${profilesDir}/korea.yaml`]),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
        throw new Error('Access denied');
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml')).rejects.toMatchObject({ exitCode: 1 });

    expect(operations).toEqual([
      'validate',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'restart'
    ]);
    expect(output.errorLines.join('\n')).toContain('COMMAND_FAILED');
    expect(output.errorLines.join('\n')).toContain('重启 mihomo.service 失败：Access denied');
  });

  test('重启返回成功结果时继续显示 status', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([`${profilesDir}/korea.yaml`]),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
        return ok(undefined);
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml');

    expect(operations).toEqual([
      'validate',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'restart',
      'status'
    ]);
    expect(output.errorLines).toEqual([]);
  });

  test('默认重启成功路径执行 systemctl restart 后继续显示 status', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const processCalls: string[][] = [];
    const process: ProcessPort = {
      execFile: async (command, args) => {
        processCalls.push([command, ...args]);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
    };

    await handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([`${profilesDir}/korea.yaml`]),
        operations
      }),
      process,
      clock: fixedClock(),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml');

    expect(processCalls).toEqual([
      ['systemctl', 'restart', 'mihomo.service']
    ]);
    expect(operations).toEqual([
      'validate',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'status'
    ]);
    expect(output.errorLines).toEqual([]);
  });

  test('重启返回错误结果时输出错误且不显示 status', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([`${profilesDir}/korea.yaml`]),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
        return err('COMMAND_FAILED', 'restart failed');
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml')).rejects.toMatchObject({ exitCode: 1, code: 'COMMAND_FAILED' });

    expect(operations).toEqual([
      'validate',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'restart'
    ]);
    expect(output.errorLines.join('\n')).toContain('COMMAND_FAILED');
    expect(output.errorLines.join('\n')).toContain('restart failed');
  });

  test('重启返回不完整结果时输出包装错误且不显示 status', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const malformedRestartResult = { ok: false } as unknown as Result<unknown>;

    await expect(handleConfigUse({
      fs: createUseFs({
        existingFiles: new Set([`${profilesDir}/korea.yaml`]),
        operations
      }),
      process: createProcess(),
      clock: fixedClock(),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
        return malformedRestartResult;
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, 'korea.yaml')).rejects.toMatchObject({ exitCode: 1, code: 'COMMAND_FAILED' });

    expect(operations).toEqual([
      'validate',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'restart'
    ]);
    expect(output.errorLines.join('\n')).toContain('COMMAND_FAILED');
    expect(output.errorLines.join('\n')).toContain('重启 mihomo.service 返回了无效结果');
  });

  test('CLI program 能解析 config list 和 config use 并显示 config 帮助', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;
    const program = createProgram({
      fs: createUseFs({
        existingFiles: new Set([targetPath]),
        yamlByPath: new Map([[targetPath, 'mode: rule\n']]),
        operations
      }),
      process: createProcess(),
      fetch: createFetch(),
      clock: fixedClock(),
      output,
      tty: { stdin: false, stdout: false },
      prompt: createPrompt(),
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      restartService: async () => {
        operations.push('restart');
      },
      showStatus: async () => {
        operations.push('status');
      }
    });

    await program.parseAsync(['node', 'mihomoctl', 'config', 'list'], { from: 'node' });
    await program.parseAsync(['node', 'mihomoctl', 'config', 'use', 'korea.yaml'], { from: 'node' });

    const configCommand = program.commands.find((command) => command.name() === 'config');
    expect(configCommand?.helpInformation()).toContain('list');
    expect(configCommand?.helpInformation()).toContain('use');
    expect(output.infoLines.join('\n')).toContain('mihomo 配置列表');
    expect(operations).toEqual([
      'validate',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'restart',
      'status'
    ]);
  });
});
