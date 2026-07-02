import type { AppErrorCode, Result } from '../core/result.js';
import type { ClockPort, FileSystemPort, OutputPort, ProcessPort, TtyPort } from '../core/dependencies.js';
import { DEFAULT_ACTIVE_CONFIG_PATH, DEFAULT_PROFILES_DIR } from '../core/paths.js';
import { listProfiles, resolveProfileName, type ProfileSummary } from '../core/profiles.js';
import { validateMihomoConfig } from '../core/mihomo-validator.js';
import { runServiceAction } from '../core/service.js';
import {
  replaceActiveConfigSymlink,
  type ReplaceActiveConfigSymlinkOptions
} from '../core/symlink.js';

const APP_ERROR_CODES = new Set<AppErrorCode>([
  'CONFIG_NOT_SYMLINK',
  'TTY_REQUIRED',
  'VALIDATION_FAILED',
  'ACTIVE_PROFILE_DELETE_FORBIDDEN',
  'NOT_FOUND',
  'COMMAND_FAILED'
]);

type ConfigListFileSystem = Pick<FileSystemPort, 'readdir' | 'realpath' | 'lstat'>;
type ConfigUseFileSystem = Pick<
  FileSystemPort,
  'lstat' | 'readFile' | 'symlink' | 'rename' | 'rm' | 'mkdir' | 'writeFile' | 'mkdtemp'
>;
type ActiveConfigSymlinkDependencies = {
  fs: Pick<FileSystemPort, 'lstat'>;
  output: OutputPort;
};
type RestartService = () => Promise<Result<unknown> | void>;
type ValidateConfig = (yamlText: string, targetProfilePath: string) => Promise<Result<void>>;
type ReplaceSymlink = (options: ReplaceActiveConfigSymlinkOptions) => Promise<void>;

export interface ConfigCommandOptions {
  dir?: string;
  activeConfigPath?: string;
}

export interface ConfigListDependencies {
  fs: ConfigListFileSystem;
  output: OutputPort;
}

export interface ConfigUseDependencies {
  fs: ConfigUseFileSystem;
  process: ProcessPort;
  clock: ClockPort;
  output: OutputPort;
  validateConfig?: ValidateConfig;
  restartService?: RestartService;
  replaceSymlink?: ReplaceSymlink;
  showStatus?: () => Promise<void>;
}

export type ConfigCommandDependencies = ConfigListDependencies & ConfigUseDependencies & {
  tty: TtyPort;
};

export class ConfigCommandError extends Error {
  readonly exitCode = 1;

  constructor(
    readonly code: AppErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export async function handleConfigList(
  deps: ConfigListDependencies,
  options?: ConfigCommandOptions,
): Promise<void> {
  const profilesDir = resolveProfilesDir(options);
  const activeConfigPath = resolveActiveConfigPath(options);

  await assertActiveConfigSymlink(deps, activeConfigPath);

  try {
    const result = await listProfiles({
      fs: deps.fs,
      profilesDir,
      activeConfigPath
    });

    deps.output.info(formatConfigList(result.profiles, result.activeProfileInProfilesDir, result.activeProfilePath));
  } catch (error: unknown) {
    if (isConfigNotSymlinkError(error, activeConfigPath)) {
      fail(deps, 'CONFIG_NOT_SYMLINK', `${activeConfigPath} 必须是 symlink`);
    }

    fail(deps, 'COMMAND_FAILED', `读取 mihomo 配置列表失败：${messageFromUnknown(error)}`);
  }
}

export async function handleConfigUse(
  deps: ConfigUseDependencies,
  fileName: string,
  options?: ConfigCommandOptions,
): Promise<void> {
  const profilesDir = resolveProfilesDir(options);
  const activeConfigPath = resolveActiveConfigPath(options);
  const targetProfilePath = resolveTargetProfilePath(deps, profilesDir, fileName);

  await assertTargetProfileFile(deps, fileName, targetProfilePath);
  await assertActiveConfigSymlink(deps, activeConfigPath);
  const yamlText = await readTargetYaml(deps, fileName, targetProfilePath);
  await validateTargetConfig(deps, yamlText, targetProfilePath);
  await replaceActiveSymlink(deps, activeConfigPath, targetProfilePath);
  await restartMihomoService(deps);
  await showStatus(deps);
}

export async function handleConfigCommand(deps: ConfigCommandDependencies): Promise<void> {
  if (!deps.tty.stdin || !deps.tty.stdout) {
    const message = [
      'TTY_REQUIRED: 非 TTY 环境需要使用明确子命令。',
      '可用的纯 CLI 替代命令：',
      'mihomoctl config list [--dir <dir>]',
      'mihomoctl config use <fileName> [--dir <dir>]'
    ].join('\n');

    fail(deps, 'TTY_REQUIRED', message);
  }

  const message = [
    '交互式配置管理尚未实现。',
    '可用的纯 CLI 替代命令：',
    'mihomoctl config list [--dir <dir>]',
    'mihomoctl config use <fileName> [--dir <dir>]'
  ].join('\n');

  fail(deps, 'COMMAND_FAILED', message);
}

function resolveProfilesDir(options: ConfigCommandOptions | undefined): string {
  return options?.dir ?? DEFAULT_PROFILES_DIR;
}

function resolveActiveConfigPath(options: ConfigCommandOptions | undefined): string {
  return options?.activeConfigPath ?? DEFAULT_ACTIVE_CONFIG_PATH;
}

async function assertActiveConfigSymlink(
  deps: ActiveConfigSymlinkDependencies,
  activeConfigPath: string,
): Promise<void> {
  try {
    const activeConfigStat = await deps.fs.lstat(activeConfigPath);

    if (!activeConfigStat.isSymbolicLink()) {
      fail(deps, 'CONFIG_NOT_SYMLINK', `${activeConfigPath} 必须是 symlink`);
    }
  } catch (error: unknown) {
    if (error instanceof ConfigCommandError) {
      throw error;
    }

    fail(deps, 'COMMAND_FAILED', `读取 active config 失败：${messageFromUnknown(error)}`);
  }
}

function formatConfigList(
  profiles: readonly ProfileSummary[],
  activeProfileInProfilesDir: boolean,
  activeProfilePath: string,
): string {
  const lines = ['mihomo 配置列表'];

  if (profiles.length === 0) {
    lines.push('  未找到 profile');
  } else {
    for (const profile of profiles) {
      lines.push(formatProfileLine(profile));
    }
  }

  if (!activeProfileInProfilesDir) {
    lines.push(`当前启用配置在外部目录：${activeProfilePath}`);
  }

  return lines.join('\n');
}

function formatProfileLine(profile: ProfileSummary): string {
  if (profile.active) {
    return `* ${profile.name}（当前）`;
  }

  return `  ${profile.name}`;
}

function resolveTargetProfilePath(
  deps: Pick<ConfigUseDependencies, 'output'>,
  profilesDir: string,
  fileName: string,
): string {
  try {
    return resolveProfileName(profilesDir, fileName);
  } catch {
    fail(deps, 'NOT_FOUND', `无效 profile 文件名：${fileName}`);
  }
}

async function assertTargetProfileFile(
  deps: ConfigUseDependencies,
  fileName: string,
  targetProfilePath: string,
): Promise<void> {
  try {
    const targetStat = await deps.fs.lstat(targetProfilePath);

    if (!targetStat.isFile()) {
      fail(deps, 'NOT_FOUND', `profile 不存在或不是普通文件：${fileName}`);
    }
  } catch (error: unknown) {
    if (error instanceof ConfigCommandError) {
      throw error;
    }

    fail(deps, 'NOT_FOUND', `profile 不存在或不是普通文件：${fileName}`);
  }
}

async function readTargetYaml(
  deps: ConfigUseDependencies,
  fileName: string,
  targetProfilePath: string,
): Promise<string> {
  try {
    return await deps.fs.readFile(targetProfilePath);
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `读取 profile ${fileName} 失败：${messageFromUnknown(error)}`);
  }
}

async function validateTargetConfig(
  deps: ConfigUseDependencies,
  yamlText: string,
  targetProfilePath: string,
): Promise<void> {
  let result: Result<void>;

  try {
    result = deps.validateConfig === undefined
      ? await validateTargetConfigWithMihomo(deps, yamlText)
      : await deps.validateConfig(yamlText, targetProfilePath);
  } catch (error: unknown) {
    fail(deps, 'VALIDATION_FAILED', `mihomo 配置校验失败：${messageFromUnknown(error)}`);
  }

  if (!result.ok) {
    fail(deps, result.error.code, result.error.message);
  }
}

async function validateTargetConfigWithMihomo(
  deps: ConfigUseDependencies,
  yamlText: string,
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
  deps: ConfigUseDependencies,
  activeConfigPath: string,
  targetProfilePath: string,
): Promise<void> {
  try {
    const replaceSymlink = deps.replaceSymlink ?? replaceActiveConfigSymlink;
    await replaceSymlink({
      activeConfigPath,
      targetProfilePath,
      fs: deps.fs,
      clock: deps.clock
    });
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `更新 active config symlink 失败：${messageFromUnknown(error)}`);
  }
}

async function restartMihomoService(deps: ConfigUseDependencies): Promise<void> {
  let result: Result<unknown> | void;

  try {
    result = deps.restartService === undefined
      ? await runServiceAction(deps.process, 'restart')
      : await deps.restartService();
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `重启 mihomo.service 失败：${messageFromUnknown(error)}`);
  }

  if (isResult(result) && !result.ok) {
    fail(deps, result.error.code, result.error.message);
  }

  if (hasBooleanOk(result) && !isResult(result)) {
    fail(deps, 'COMMAND_FAILED', '重启 mihomo.service 返回了无效结果');
  }
}

async function showStatus(deps: ConfigUseDependencies): Promise<void> {
  if (deps.showStatus === undefined) {
    return;
  }

  try {
    await deps.showStatus();
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `显示 status 失败：${messageFromUnknown(error)}`);
  }
}

function isResult(value: Result<unknown> | void): value is Result<unknown> {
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

function hasBooleanOk(value: Result<unknown> | void): boolean {
  if (typeof value !== 'object' || value === null || !('ok' in value)) {
    return false;
  }

  return typeof value.ok === 'boolean';
}

function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === 'string' && APP_ERROR_CODES.has(value as AppErrorCode);
}

function isConfigNotSymlinkError(error: unknown, activeConfigPath: string): boolean {
  return messageFromUnknown(error) === `${activeConfigPath} 必须是 symlink`;
}

function fail(
  deps: Pick<ConfigListDependencies, 'output'>,
  code: AppErrorCode,
  message: string,
): never {
  deps.output.error(`${code}: ${message}`);
  throw new ConfigCommandError(code, message);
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
