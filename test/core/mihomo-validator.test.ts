import { describe, expect, test } from 'vitest';
import type { FileRemoveOptions } from '../../src/core/dependencies.js';
import { validateMihomoConfig } from '../../src/core/mihomo-validator.js';

interface CallRecord {
  name: 'mkdir' | 'writeFile' | 'execFile' | 'rm';
  args: readonly unknown[];
}

const tempDir = '/tmp/mihomoctl-test';
const yamlText = 'mode: rule\n';
const expectedRemoveOptions: FileRemoveOptions = { recursive: true, force: true };

describe('validateMihomoConfig', () => {
  test('把候选配置写入临时 config.yaml 并执行 mihomo -t -d 且清理临时目录', async () => {
    const calls: CallRecord[] = [];
    const result = await validateMihomoConfig({
      yamlText,
      tempDir,
      fs: {
        mkdir: async (path, options) => {
          calls.push({ name: 'mkdir', args: [path, options] });
        },
        writeFile: async (path, data) => {
          calls.push({ name: 'writeFile', args: [path, data] });
        },
        rm: async (path, options) => {
          calls.push({ name: 'rm', args: [path, options] });
        }
      },
      process: {
        execFile: async (command, args) => {
          calls.push({ name: 'execFile', args: [command, args] });
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        }
      }
    });

    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      { name: 'mkdir', args: [tempDir, { recursive: true }] },
      { name: 'writeFile', args: [`${tempDir}/config.yaml`, yamlText] },
      { name: 'execFile', args: ['mihomo', ['-t', '-d', tempDir]] },
      { name: 'rm', args: [tempDir, expectedRemoveOptions] }
    ]);
  });

  test('mihomo 校验失败时返回 stderr 并清理临时目录', async () => {
    const removedCalls: CallRecord[] = [];
    const result = await validateMihomoConfig({
      yamlText,
      tempDir,
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async (path, options) => {
          removedCalls.push({ name: 'rm', args: [path, options] });
        }
      },
      process: {
        execFile: async () => ({
          exitCode: 1,
          stdout: 'stdout detail',
          stderr: 'stderr detail'
        })
      }
    });

    if (result.ok) {
      throw new Error('预期校验失败');
    }

    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.message).toContain('stderr detail');
    expect(removedCalls).toEqual([{ name: 'rm', args: [tempDir, expectedRemoveOptions] }]);
  });

  test('mihomo 校验失败且没有 stderr 时返回 stdout 并清理临时目录', async () => {
    const removedCalls: CallRecord[] = [];
    const result = await validateMihomoConfig({
      yamlText,
      tempDir,
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async (path, options) => {
          removedCalls.push({ name: 'rm', args: [path, options] });
        }
      },
      process: {
        execFile: async () => ({
          exitCode: 1,
          stdout: 'stdout detail',
          stderr: ''
        })
      }
    });

    if (result.ok) {
      throw new Error('预期校验失败');
    }

    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.message).toContain('stdout detail');
    expect(removedCalls).toEqual([{ name: 'rm', args: [tempDir, expectedRemoveOptions] }]);
  });

  test('writeFile 抛异常时仍尝试清理并返回 VALIDATION_FAILED', async () => {
    const removedCalls: CallRecord[] = [];
    const result = await validateMihomoConfig({
      yamlText,
      tempDir,
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => {
          throw new Error('write failed');
        },
        rm: async (path, options) => {
          removedCalls.push({ name: 'rm', args: [path, options] });
        }
      },
      process: {
        execFile: async () => ({ exitCode: 0, stdout: 'ok', stderr: '' })
      }
    });

    if (result.ok) {
      throw new Error('预期校验失败');
    }

    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.message).toContain('write failed');
    expect(removedCalls).toEqual([{ name: 'rm', args: [tempDir, expectedRemoveOptions] }]);
  });

  test('execFile 抛异常时仍尝试清理并返回 VALIDATION_FAILED', async () => {
    const removedCalls: CallRecord[] = [];
    const result = await validateMihomoConfig({
      yamlText,
      tempDir,
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async (path, options) => {
          removedCalls.push({ name: 'rm', args: [path, options] });
        }
      },
      process: {
        execFile: async () => {
          throw new Error('mihomo missing');
        }
      }
    });

    if (result.ok) {
      throw new Error('预期校验失败');
    }

    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.message).toContain('mihomo missing');
    expect(removedCalls).toEqual([{ name: 'rm', args: [tempDir, expectedRemoveOptions] }]);
  });

  test('rm 抛错不覆盖原始成功结果', async () => {
    const result = await validateMihomoConfig({
      yamlText,
      tempDir,
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async () => {
          throw new Error('cleanup failed');
        }
      },
      process: {
        execFile: async () => ({ exitCode: 0, stdout: 'ok', stderr: '' })
      }
    });

    expect(result.ok).toBe(true);
  });

  test('rm 抛错不覆盖原始失败结果', async () => {
    const result = await validateMihomoConfig({
      yamlText,
      tempDir,
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async () => {
          throw new Error('cleanup failed');
        }
      },
      process: {
        execFile: async () => ({ exitCode: 1, stdout: '', stderr: 'stderr detail' })
      }
    });

    if (result.ok) {
      throw new Error('预期校验失败');
    }

    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.message).toContain('stderr detail');
  });
});
