import { posix as pathPosix } from 'node:path';
import type { FileSystemPort, ProcessPort, ProcessResult } from './dependencies.js';
import { err, ok, type Result } from './result.js';

export interface ValidateMihomoConfigOptions {
  yamlText: string;
  tempDir: string;
  fs: Pick<FileSystemPort, 'mkdir' | 'writeFile' | 'rm'>;
  process: Pick<ProcessPort, 'execFile'>;
}

export async function validateMihomoConfig(options: ValidateMihomoConfigOptions): Promise<Result<void>> {
  try {
    await options.fs.mkdir(options.tempDir, { recursive: true });
    await options.fs.writeFile(pathPosix.join(options.tempDir, 'config.yaml'), options.yamlText);

    const validation = await options.process.execFile('mihomo', ['-t', '-d', options.tempDir]);

    if (validation.exitCode === 0) {
      return ok(undefined);
    }

    return validationFailed(validation);
  } catch (error: unknown) {
    return err('VALIDATION_FAILED', `mihomo 配置校验失败: ${messageFromUnknown(error)}`);
  } finally {
    await cleanupTempDir(options);
  }
}

function validationFailed(result: ProcessResult): Result<void> {
  const detail = result.stderr.trim() || result.stdout.trim() || `exitCode ${result.exitCode}`;

  return err('VALIDATION_FAILED', `mihomo 配置校验失败: ${detail}`);
}

async function cleanupTempDir(options: ValidateMihomoConfigOptions): Promise<void> {
  try {
    await options.fs.rm(options.tempDir, { recursive: true, force: true });
  } catch {
    // 清理失败不覆盖原始校验结果。
  }
}

function messageFromUnknown(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  if (typeof error === 'string' && error.length > 0) {
    return error;
  }

  return '未知错误';
}
