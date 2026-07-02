import { posix as pathPosix } from 'node:path';
import type { ClockPort, FileSystemPort, ProcessPort, TtyPort } from './dependencies.js';
import { normalizeMihomoConfigYaml } from './config-yaml.js';
import { validateMihomoConfig } from './mihomo-validator.js';
import { err, ok, type AppErrorCode, type Result } from './result.js';
import { runServiceAction } from './service.js';
import {
  replaceActiveConfigSymlink,
  type ReplaceActiveConfigSymlinkOptions
} from './symlink.js';

export type MigrationStep =
  | {
    kind: 'backup-active-config';
    source: string;
    destination: string;
  }
  | {
    kind: 'import-active-config';
    source: string;
    destination: string;
  }
  | {
    kind: 'validate-imported-profile';
    path: string;
  }
  | {
    kind: 'replace-active-symlink';
    targetProfilePath: string;
    activeConfigPath: string;
  }
  | {
    kind: 'restart-mihomo-service';
    service: 'mihomo';
  }
  | {
    kind: 'show-status';
  };

export interface ConfigMigrationPlan {
  activeConfigPath: string;
  backupPath: string;
  importedProfilePath: string;
  steps: readonly MigrationStep[];
}

export interface PlanConfigMigrationOptions {
  activeConfigPath: string;
  profilesDir: string;
  tty: Pick<TtyPort, 'stdin' | 'stdout'>;
  clock?: Pick<ClockPort, 'now'>;
}

export type MigrationFileSystem = Pick<
  FileSystemPort,
  'copyFile' | 'readFile' | 'writeFile' | 'mkdir' | 'rm' | 'symlink' | 'rename' | 'mkdtemp'
>;

export type MigrationValidateConfig = (yamlText: string, targetProfilePath: string) => Promise<Result<void>>;
export type MigrationReplaceSymlink = (options: ReplaceActiveConfigSymlinkOptions) => Promise<void>;
export type MigrationRestartService = () => Promise<Result<unknown> | void>;
export type MigrationShowStatus = () => Promise<Result<unknown> | void>;

export interface ExecuteConfigMigrationDependencies {
  fs: MigrationFileSystem;
  process: ProcessPort;
  clock: ClockPort;
  validateConfig?: MigrationValidateConfig;
  replaceSymlink?: MigrationReplaceSymlink;
  restartService?: MigrationRestartService;
  showStatus?: MigrationShowStatus;
  normalizeConfig?: (yamlText: string) => string;
}

const systemClock: Pick<ClockPort, 'now'> = {
  now: () => new Date()
};

export async function planConfigMigration(options: PlanConfigMigrationOptions): Promise<Result<ConfigMigrationPlan>> {
  if (!options.tty.stdin || !options.tty.stdout) {
    return err(
      'TTY_REQUIRED',
      '检测到 /etc/mihomo/config.yaml 是普通文件；非 TTY 环境不会执行迁移，请运行 mihomoctl config。'
    );
  }

  const timestamp = formatTimestamp((options.clock ?? systemClock).now());
  const backupPath = `${options.activeConfigPath}.mihomoctl-${timestamp}.bak`;
  const importedProfilePath = pathPosix.join(options.profilesDir, `imported-${timestamp}.yaml`);

  return ok({
    activeConfigPath: options.activeConfigPath,
    backupPath,
    importedProfilePath,
    steps: [
      {
        kind: 'backup-active-config',
        source: options.activeConfigPath,
        destination: backupPath
      },
      {
        kind: 'import-active-config',
        source: options.activeConfigPath,
        destination: importedProfilePath
      },
      {
        kind: 'validate-imported-profile',
        path: importedProfilePath
      },
      {
        kind: 'replace-active-symlink',
        targetProfilePath: importedProfilePath,
        activeConfigPath: options.activeConfigPath
      },
      {
        kind: 'restart-mihomo-service',
        service: 'mihomo'
      },
      {
        kind: 'show-status'
      }
    ]
  });
}

export async function executeConfigMigration(
  plan: ConfigMigrationPlan,
  deps: ExecuteConfigMigrationDependencies
): Promise<Result<void>> {
  const backupResult = await backupActiveConfig(plan, deps);
  if (!backupResult.ok) {
    return backupResult;
  }

  const yamlResult = await readActiveConfig(plan, deps);
  if (!yamlResult.ok) {
    return yamlResult;
  }

  const normalizedResult = normalizeImportedProfile(yamlResult.value, deps);
  if (!normalizedResult.ok) {
    return normalizedResult;
  }

  const writeResult = await writeImportedProfile(plan, deps, normalizedResult.value);
  if (!writeResult.ok) {
    return writeResult;
  }

  const validateResult = await validateImportedProfile(plan, deps, normalizedResult.value);
  if (!validateResult.ok) {
    return validateResult;
  }

  const replaceResult = await replaceActiveSymlink(plan, deps);
  if (!replaceResult.ok) {
    return replaceResult;
  }

  const restartResult = await restartMihomoService(deps);
  if (!restartResult.ok) {
    return restartResult;
  }

  return showStatus(deps);
}

function formatTimestamp(date: Date): string {
  return [
    date.getUTCFullYear().toString(),
    pad2(date.getUTCMonth() + 1),
    pad2(date.getUTCDate()),
    pad2(date.getUTCHours()),
    pad2(date.getUTCMinutes()),
    pad2(date.getUTCSeconds()),
    pad3(date.getUTCMilliseconds())
  ].join('');
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function pad3(value: number): string {
  return value.toString().padStart(3, '0');
}

async function backupActiveConfig(
  plan: ConfigMigrationPlan,
  deps: ExecuteConfigMigrationDependencies
): Promise<Result<void>> {
  try {
    await deps.fs.copyFile(plan.activeConfigPath, plan.backupPath);
    return ok(undefined);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `备份 active config 失败：${messageFromUnknown(error)}`);
  }
}

async function readActiveConfig(
  plan: ConfigMigrationPlan,
  deps: ExecuteConfigMigrationDependencies
): Promise<Result<string>> {
  try {
    return ok(await deps.fs.readFile(plan.activeConfigPath));
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `读取 active config 失败：${messageFromUnknown(error)}`);
  }
}

function normalizeImportedProfile(
  yamlText: string,
  deps: ExecuteConfigMigrationDependencies
): Result<string> {
  try {
    const normalizeConfig = deps.normalizeConfig ?? normalizeMihomoConfigYaml;
    return ok(normalizeConfig(yamlText));
  } catch (error: unknown) {
    return err('VALIDATION_FAILED', `mihomo 配置解析失败：${messageFromUnknown(error)}`);
  }
}

async function writeImportedProfile(
  plan: ConfigMigrationPlan,
  deps: ExecuteConfigMigrationDependencies,
  yamlText: string
): Promise<Result<void>> {
  try {
    await deps.fs.writeFile(plan.importedProfilePath, yamlText);
    return ok(undefined);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `写入 imported profile 失败：${messageFromUnknown(error)}`);
  }
}

async function validateImportedProfile(
  plan: ConfigMigrationPlan,
  deps: ExecuteConfigMigrationDependencies,
  yamlText: string
): Promise<Result<void>> {
  try {
    const result = deps.validateConfig === undefined
      ? await validateImportedProfileWithMihomo(deps, yamlText)
      : await deps.validateConfig(yamlText, plan.importedProfilePath);

    return result;
  } catch (error: unknown) {
    return err('VALIDATION_FAILED', `mihomo 配置校验失败：${messageFromUnknown(error)}`);
  }
}

async function validateImportedProfileWithMihomo(
  deps: ExecuteConfigMigrationDependencies,
  yamlText: string
): Promise<Result<void>> {
  const tempDir = await deps.fs.mkdtemp('/tmp/mihomoctl-validate-');

  return validateMihomoConfig({
    yamlText,
    tempDir,
    fs: deps.fs,
    process: deps.process
  });
}

async function replaceActiveSymlink(
  plan: ConfigMigrationPlan,
  deps: ExecuteConfigMigrationDependencies
): Promise<Result<void>> {
  try {
    const replaceSymlink = deps.replaceSymlink ?? replaceActiveConfigSymlink;
    await replaceSymlink({
      activeConfigPath: plan.activeConfigPath,
      targetProfilePath: plan.importedProfilePath,
      fs: deps.fs,
      clock: deps.clock
    });

    return ok(undefined);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `更新 active config symlink 失败：${messageFromUnknown(error)}`);
  }
}

async function restartMihomoService(
  deps: ExecuteConfigMigrationDependencies
): Promise<Result<void>> {
  try {
    const result = deps.restartService === undefined
      ? await runServiceAction(deps.process, 'restart')
      : await deps.restartService();

    return resultToVoid(result, '重启 mihomo.service 返回了无效结果');
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `重启 mihomo.service 失败：${messageFromUnknown(error)}`);
  }
}

async function showStatus(
  deps: ExecuteConfigMigrationDependencies
): Promise<Result<void>> {
  if (deps.showStatus === undefined) {
    return ok(undefined);
  }

  try {
    const result = await deps.showStatus();
    return resultToVoid(result, '显示 status 返回了无效结果');
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `显示 status 失败：${messageFromUnknown(error)}`);
  }
}

function resultToVoid(
  result: Result<unknown> | void,
  invalidMessage: string
): Result<void> {
  if (result === undefined) {
    return ok(undefined);
  }

  if (isResult(result)) {
    return result.ok ? ok(undefined) : result;
  }

  return err('COMMAND_FAILED', invalidMessage);
}

function isResult(value: unknown): value is Result<unknown> {
  if (typeof value !== 'object' || value === null || !('ok' in value)) {
    return false;
  }

  const candidate = value as { readonly ok: unknown };

  if (candidate.ok === true) {
    return 'value' in value;
  }

  if (candidate.ok !== false || !('error' in value)) {
    return false;
  }

  const errorCandidate = value.error;
  if (typeof errorCandidate !== 'object' || errorCandidate === null) {
    return false;
  }

  const error = errorCandidate as {
    readonly code?: unknown;
    readonly message?: unknown;
  };

  return isAppErrorCode(error.code) && typeof error.message === 'string';
}

function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === 'string' && APP_ERROR_CODES.has(value as AppErrorCode);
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

const APP_ERROR_CODES = new Set<AppErrorCode>([
  'CONFIG_NOT_SYMLINK',
  'TTY_REQUIRED',
  'VALIDATION_FAILED',
  'ACTIVE_PROFILE_DELETE_FORBIDDEN',
  'NOT_FOUND',
  'COMMAND_FAILED'
]);
