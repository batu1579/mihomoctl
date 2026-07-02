import { describe, expect, test } from 'vitest';
import { validateMihomoConfig } from '../../src/core/mihomo-validator.js';

describe('validateMihomoConfig', () => {
  test('把候选配置写入临时 config.yaml 并执行 mihomo -t -d', async () => {
    const calls: string[][] = [];
    const result = await validateMihomoConfig({
      yamlText: 'mode: rule\n',
      tempDir: '/tmp/mihomoctl-test',
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async () => undefined
      },
      process: {
        execFile: async (command, args) => {
          calls.push([command, ...args]);
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        }
      }
    });

    expect(result.ok).toBe(true);
    expect(calls).toEqual([['mihomo', '-t', '-d', '/tmp/mihomoctl-test']]);
  });

  test('mihomo 校验失败时返回错误并清理临时目录', async () => {
    const removedPaths: string[] = [];
    const result = await validateMihomoConfig({
      yamlText: 'mode: rule\n',
      tempDir: '/tmp/mihomoctl-test',
      fs: {
        mkdir: async () => undefined,
        writeFile: async () => undefined,
        rm: async (path) => {
          removedPaths.push(path);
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
    expect(removedPaths).toEqual(['/tmp/mihomoctl-test']);
  });
});
