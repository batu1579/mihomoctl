import { describe, expect, test } from 'vitest';
import { handleConfigAdd } from '../../src/commands/config.js';
import type {
  ClockPort,
  FetchPort,
  FetchResponse,
  FileStat,
  FileSystemPort,
  OutputPort,
  ProcessPort
} from '../../src/core/dependencies.js';
import { err, ok, type Result } from '../../src/core/result.js';

interface CapturedOutput extends OutputPort {
  readonly infoLines: readonly string[];
  readonly warnLines: readonly string[];
  readonly errorLines: readonly string[];
  readonly writes: readonly string[];
}

interface AddFsOptions {
  readonly operations?: string[];
  readonly existingFiles?: ReadonlySet<string>;
  readonly otherExistingPaths?: ReadonlySet<string>;
  readonly writtenFiles?: Map<string, string>;
  readonly writeError?: Error;
  readonly activeConfigIsSymlink?: boolean;
}

const activeConfigPath = '/etc/mihomo/config.yaml';
const profilesDir = '/etc/mihomo/profiles';
const subscriptionUrl = 'https://sub.example/korea';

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

function notFoundError(path: string): Error & { code: string } {
  const error = new Error(`ENOENT: no such file or directory, lstat '${path}'`) as Error & { code: string };
  error.code = 'ENOENT';
  return error;
}

function createAddFs(options: AddFsOptions = {}): FileSystemPort {
  const writtenFiles = options.writtenFiles ?? new Map<string, string>();
  const existingFiles = options.existingFiles ?? new Set<string>();

  return {
    readFile: async (path: string) => {
      options.operations?.push(`read ${path}`);
      return writtenFiles.get(path) ?? 'mode: rule\n';
    },
    writeFile: async (path: string, data: string) => {
      options.operations?.push(`write ${path}`);

      if (options.writeError !== undefined) {
        throw options.writeError;
      }

      writtenFiles.set(path, data);
    },
    copyFile: async () => undefined,
    rename: async (source: string, destination: string) => {
      options.operations?.push(`rename ${source} ${destination}`);
    },
    rm: async () => undefined,
    mkdir: async () => undefined,
    readdir: async () => [],
    lstat: async (path: string) => {
      if (path === activeConfigPath) {
        return stat({ symlink: options.activeConfigIsSymlink ?? true });
      }

      if (existingFiles.has(path) || writtenFiles.has(path)) {
        return stat({ file: true });
      }

      if (options.otherExistingPaths?.has(path) === true) {
        return stat({});
      }

      throw notFoundError(path);
    },
    stat: async (path: string) => stat({ file: existingFiles.has(path) || writtenFiles.has(path) }),
    readlink: async () => '',
    symlink: async (target: string, path: string) => {
      options.operations?.push(`symlink ${target} ${path}`);
    },
    realpath: async (path: string) => path,
    mkdtemp: async () => '/tmp/mihomoctl-validate'
  };
}

function createProcess(options: { readonly operations?: string[] } = {}): ProcessPort {
  return {
    execFile: async (command: string, args: readonly string[]) => {
      options.operations?.push(`exec ${command} ${args.join(' ')}`);
      return { exitCode: 0, stdout: '', stderr: '' };
    }
  };
}

function fixedClock(): ClockPort {
  return {
    now: () => new Date('2026-07-02T00:00:00.000Z')
  };
}

function createFetch(options: {
  readonly operations?: string[];
  readonly status?: number;
  readonly body?: string;
  readonly fetchError?: Error;
  readonly textError?: Error;
} = {}): FetchPort {
  return {
    fetch: async (url: string | URL) => {
      options.operations?.push(`fetch ${String(url)}`);

      if (options.fetchError !== undefined) {
        throw options.fetchError;
      }

      return createResponse({
        operations: options.operations,
        status: options.status ?? 200,
        body: options.body ?? 'proxies: []\n',
        textError: options.textError
      });
    }
  };
}

function createResponse(options: {
  readonly operations?: string[];
  readonly status: number;
  readonly body: string;
  readonly textError?: Error;
}): FetchResponse {
  return {
    ok: options.status >= 200 && options.status < 300,
    status: options.status,
    headers: {
      get: () => null
    },
    text: async () => {
      options.operations?.push('text');

      if (options.textError !== undefined) {
        throw options.textError;
      }

      return options.body;
    },
    json: async (): Promise<unknown> => null
  };
}

describe('config add command', () => {
  test('下载后补齐校验并保存 profile，默认不切换', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const writtenFiles = new Map<string, string>();
    const targetPath = `${profilesDir}/korea.yaml`;
    let validatedYaml = '';

    await handleConfigAdd({
      fs: createAddFs({ operations, writtenFiles }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations, body: 'proxies: []\n' }),
      output,
      validateConfig: async (yamlText: string, targetProfilePath: string): Promise<Result<void>> => {
        operations.push(`validate ${targetProfilePath}`);
        validatedYaml = yamlText;
        return ok(undefined);
      },
      useConfig: async () => {
        operations.push('use');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text',
      'validate /etc/mihomo/profiles/korea.yaml',
      'write /etc/mihomo/profiles/korea.yaml'
    ]);
    expect(validatedYaml).toContain('mode: rule');
    expect(validatedYaml).toContain('external-controller: 127.0.0.1:9090');
    expect(validatedYaml).toContain('store-selected: true');
    expect(writtenFiles.get(targetPath)).toBe(validatedYaml);
    expect([...writtenFiles.keys()]).toEqual([targetPath]);
    expect(output.infoLines).toEqual(['已保存 profile：korea.yaml']);
    expect(output.errorLines).toEqual([]);
  });

  test('目标 profile 已存在时不下载不写入', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;

    await expect(handleConfigAdd({
      fs: createAddFs({
        operations,
        existingFiles: new Set([targetPath])
      }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      useConfig: async () => {
        operations.push('use');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual([]);
    expect(output.errorLines.join('\n')).toContain('profile 已存在：korea.yaml');
  });

  test('目标存在但不是常规文件目录或 symlink 时不下载不写入', async () => {
    const output = createOutput();
    const operations: string[] = [];
    const targetPath = `${profilesDir}/korea.yaml`;

    await expect(handleConfigAdd({
      fs: createAddFs({
        operations,
        otherExistingPaths: new Set([targetPath])
      }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      useConfig: async () => {
        operations.push('use');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual([]);
    expect(output.errorLines.join('\n')).toContain('profile 已存在：korea.yaml');
  });

  test('启用选项在写入后调用 config use 流程', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations }),
      output,
      validateConfig: async (_yamlText: string, targetProfilePath: string): Promise<Result<void>> => {
        operations.push(`validate ${targetProfilePath}`);
        return ok(undefined);
      },
      useConfig: async (fileName: string, options: { readonly dir?: string }) => {
        operations.push(`use ${fileName} ${options.dir ?? ''}`);
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text',
      'validate /etc/mihomo/profiles/korea.yaml',
      'write /etc/mihomo/profiles/korea.yaml',
      'use korea.yaml /etc/mihomo/profiles'
    ]);
    expect(output.errorLines).toEqual([]);
  });

  test('未注入 useConfig 时使用默认 config use 流程', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess({ operations }),
      clock: fixedClock(),
      fetch: createFetch({ operations }),
      output,
      validateConfig: async (yamlText: string, targetProfilePath: string): Promise<Result<void>> => {
        const yamlKind = yamlText.includes('external-controller: 127.0.0.1:9090') ? 'normalized' : 'raw';
        operations.push(`validate ${targetProfilePath} ${yamlKind}`);
        return ok(undefined);
      },
      showStatus: async () => {
        operations.push('status');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text',
      'validate /etc/mihomo/profiles/korea.yaml normalized',
      'write /etc/mihomo/profiles/korea.yaml',
      'read /etc/mihomo/profiles/korea.yaml',
      'validate /etc/mihomo/profiles/korea.yaml normalized',
      'symlink /etc/mihomo/profiles/korea.yaml /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp',
      'rename /etc/mihomo/.config.yaml.mihomoctl-20260702000000000.tmp /etc/mihomo/config.yaml',
      'exec systemctl restart mihomo.service',
      'status'
    ]);
    expect(output.errorLines).toEqual([]);
  });

  test('HTTP 失败时不校验不写入', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations, status: 503 }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      useConfig: async () => {
        operations.push('use');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual(['fetch https://sub.example/korea']);
    expect(output.errorLines.join('\n')).toContain('COMMAND_FAILED');
    expect(output.errorLines.join('\n')).toContain('HTTP 503');
  });

  test('下载抛错时输出中文错误且不写入', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations, fetchError: new Error('network down') }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual(['fetch https://sub.example/korea']);
    expect(output.errorLines.join('\n')).toContain('下载订阅失败：network down');
  });

  test('读取订阅文本抛错时不校验不写入', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations, textError: new Error('bad body') }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text'
    ]);
    expect(output.errorLines.join('\n')).toContain('读取订阅内容失败：bad body');
  });

  test('订阅内容不是合法 YAML 时不校验不写入', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations, body: 'proxies: [\n' }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      useConfig: async () => {
        operations.push('use');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true })).rejects.toMatchObject({
      exitCode: 1,
      code: 'VALIDATION_FAILED'
    });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text'
    ]);
    expect(output.errorLines.join('\n')).toContain('mihomo 配置解析失败');
  });

  test('校验失败时不写入不切换', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return err('VALIDATION_FAILED', 'broken yaml');
      },
      useConfig: async () => {
        operations.push('use');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true })).rejects.toMatchObject({
      exitCode: 1,
      code: 'VALIDATION_FAILED'
    });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text',
      'validate'
    ]);
    expect(output.errorLines.join('\n')).toContain('broken yaml');
  });

  test('写入失败时不切换并输出命令错误', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigAdd({
      fs: createAddFs({ operations, writeError: new Error('disk full') }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      useConfig: async () => {
        operations.push('use');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text',
      'validate',
      'write /etc/mihomo/profiles/korea.yaml'
    ]);
    expect(output.errorLines.join('\n')).toContain('保存 profile korea.yaml 失败：disk full');
  });

  test('切换失败时整体失败并输出错误', async () => {
    const output = createOutput();
    const operations: string[] = [];

    await expect(handleConfigAdd({
      fs: createAddFs({ operations }),
      process: createProcess(),
      clock: fixedClock(),
      fetch: createFetch({ operations }),
      output,
      validateConfig: async () => {
        operations.push('validate');
        return ok(undefined);
      },
      useConfig: async () => {
        operations.push('use');
        throw new Error('switch failed');
      }
    }, subscriptionUrl, { name: 'korea.yaml', dir: profilesDir, use: true })).rejects.toMatchObject({
      exitCode: 1,
      code: 'COMMAND_FAILED'
    });

    expect(operations).toEqual([
      'fetch https://sub.example/korea',
      'text',
      'validate',
      'write /etc/mihomo/profiles/korea.yaml',
      'use'
    ]);
    expect(output.errorLines.join('\n')).toContain('切换 profile 失败：switch failed');
  });

  test('非法文件名不下载不写入', async () => {
    for (const fileName of ['../x.yaml', '/etc/mihomo/profiles/korea.yaml', 'korea.txt']) {
      const output = createOutput();
      const operations: string[] = [];

      await expect(handleConfigAdd({
        fs: createAddFs({ operations }),
        process: createProcess(),
        clock: fixedClock(),
        fetch: createFetch({ operations }),
        output,
        validateConfig: async () => {
          operations.push('validate');
          return ok(undefined);
        }
      }, subscriptionUrl, { name: fileName, dir: profilesDir })).rejects.toMatchObject({
        exitCode: 1,
        code: 'NOT_FOUND'
      });

      expect(operations).toEqual([]);
      expect(output.errorLines.join('\n')).toContain('无效 profile 文件名');
    }
  });
});
