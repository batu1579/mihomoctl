import { posix as pathPosix } from 'node:path';
import { err, ok, type AppErrorCode, type Result } from '../core/result.js';
import type { ClockPort, FetchPort, FileSystemPort, OutputPort, ProcessPort, PromptChoice, PromptPort, TtyPort } from '../core/dependencies.js';
import { DEFAULT_ACTIVE_CONFIG_PATH, DEFAULT_PROFILES_DIR } from '../core/paths.js';
import { listProfiles, resolveProfileName, type ProfileSummary } from '../core/profiles.js';
import { validateMihomoConfig } from '../core/mihomo-validator.js';
import { normalizeMihomoConfigYaml } from '../core/config-yaml.js';
import { runServiceAction } from '../core/service.js';
import { executeConfigMigration, planConfigMigration, type ConfigMigrationPlan } from '../core/migration.js';
import {
  replaceActiveConfigSymlink,
  type ReplaceActiveConfigSymlinkOptions
} from '../core/symlink.js';
import { pickFromLargeList, selectFromShortList } from '../ui/pick.js';

const APP_ERROR_CODES = new Set<AppErrorCode>([
  'CONFIG_NOT_SYMLINK',
  'TTY_REQUIRED',
  'VALIDATION_FAILED',
  'ACTIVE_PROFILE_DELETE_FORBIDDEN',
  'NOT_FOUND',
  'COMMAND_FAILED'
]);

type ConfigListFileSystem = Pick<FileSystemPort, 'readdir' | 'realpath' | 'lstat'>;
type ConfigDeleteFileSystem = Pick<FileSystemPort, 'lstat' | 'realpath' | 'rm'>;
type ConfigRenameFileSystem = Pick<FileSystemPort, 'lstat' | 'realpath' | 'link' | 'rename' | 'symlink' | 'rm' | 'readdir'>;
type ConfigUseFileSystem = Pick<
  FileSystemPort,
  'lstat' | 'readFile' | 'symlink' | 'rename' | 'rm' | 'mkdir' | 'writeFile' | 'mkdtemp'
>;
type ConfigInteractiveFileSystem = ConfigUseFileSystem
  & ConfigListFileSystem
  & Pick<FileSystemPort, 'copyFile'>;
type ActiveConfigSymlinkDependencies = {
  fs: Pick<FileSystemPort, 'lstat'>;
  output: OutputPort;
};
type ProfileFileDependencies = {
  fs: Pick<FileSystemPort, 'lstat'>;
  output: OutputPort;
};
type ProfileRealPathDependencies = {
  fs: Pick<FileSystemPort, 'realpath'>;
  output: OutputPort;
};
type ReplaceActiveSymlinkDependencies = {
  fs: Pick<FileSystemPort, 'symlink' | 'rename' | 'rm'>;
  clock: ClockPort;
  output: OutputPort;
  replaceSymlink?: ReplaceSymlink;
};
type RestartService = () => Promise<Result<unknown> | void>;
type ValidateConfig = (yamlText: string, targetProfilePath: string) => Promise<Result<void>>;
type ReplaceSymlink = (options: ReplaceActiveConfigSymlinkOptions) => Promise<void>;
type UseConfig = (fileName: string, options: ConfigCommandOptions) => Promise<void>;
type ListConfig = (options: ConfigCommandOptions) => Promise<void>;
type ConfigInteractiveAction = 'list' | 'use' | 'add' | 'delete' | 'rename';

export interface ConfigCommandOptions {
  dir?: string;
  activeConfigPath?: string;
}

export interface ConfigDeleteOptions extends ConfigCommandOptions {
  yes?: boolean;
  confirmed?: boolean;
}

export interface ConfigAddOptions extends ConfigCommandOptions {
  name: string;
  use?: boolean;
}

export interface ConfigListDependencies {
  fs: ConfigListFileSystem;
  output: OutputPort;
}

export interface ConfigDeleteDependencies {
  fs: ConfigDeleteFileSystem;
  output: OutputPort;
}

export interface ConfigRenameDependencies {
  fs: ConfigRenameFileSystem;
  clock: ClockPort;
  output: OutputPort;
  replaceSymlink?: ReplaceSymlink;
  listConfig?: ListConfig;
}

export interface ConfigAddDependencies extends ConfigUseDependencies {
  fetch: FetchPort;
  useConfig?: UseConfig;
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

export interface ConfigInteractiveDependencies {
  fs: ConfigInteractiveFileSystem;
  process: ProcessPort;
  clock: ClockPort;
  output: OutputPort;
  tty: TtyPort;
  prompt: PromptPort;
  validateConfig?: ValidateConfig;
  restartService?: RestartService;
  replaceSymlink?: ReplaceSymlink;
  showStatus?: () => Promise<void>;
  listConfig?: ListConfig;
  useConfig?: UseConfig;
}

export type ConfigCommandDependencies = ConfigInteractiveDependencies;

const CONFIG_INTERACTIVE_TTY_REQUIRED_MESSAGE = '当前环境没有可用 TTY，无法使用交互式配置管理；请改用 mihomoctl config list/use/add/delete/rename。';

const CONFIG_MENU_CHOICES: readonly PromptChoice<ConfigInteractiveAction>[] = [
  { name: '列出 profile', value: 'list', description: '执行 mihomoctl config list' },
  { name: '启用 profile', value: 'use', description: '选择并切换到已有 profile' },
  { name: '添加 profile', value: 'add', description: '请改用 mihomoctl config add <subscriptionUrl> --name <fileName>' },
  { name: '删除 profile', value: 'delete', description: '请改用 mihomoctl config delete <fileName> --yes' },
  { name: '重命名 profile', value: 'rename', description: '请改用 mihomoctl config rename <oldName> <newName>' }
];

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

export async function handleConfigAdd(
  deps: ConfigAddDependencies,
  subscriptionUrl: string,
  options: ConfigAddOptions,
): Promise<void> {
  const profilesDir = resolveProfilesDir(options);
  const targetProfilePath = resolveTargetProfilePath(deps, profilesDir, options.name);

  await assertProfileDoesNotExist(deps, options.name, targetProfilePath);

  const downloadedYaml = await downloadSubscriptionYaml(deps, subscriptionUrl);
  const normalizedYaml = normalizeDownloadedYaml(deps, downloadedYaml);

  await validateTargetConfig(deps, normalizedYaml, targetProfilePath);
  await writeProfileConfig(deps, options.name, targetProfilePath, normalizedYaml);
  deps.output.info(`已保存 profile：${options.name}`);

  if (options.use === true) {
    await useAddedProfile(deps, options.name, toUseOptions(profilesDir, options));
  }
}

export async function handleConfigDelete(
  deps: ConfigDeleteDependencies,
  fileName: string,
  options: ConfigDeleteOptions = {},
): Promise<void> {
  const profilesDir = resolveProfilesDir(options);
  const activeConfigPath = resolveActiveConfigPath(options);
  const targetProfilePath = resolveTargetProfilePath(deps, profilesDir, fileName);

  await assertTargetProfileFile(deps, fileName, targetProfilePath);
  await assertActiveConfigSymlink(deps, activeConfigPath);
  await assertProfileIsNotActive(deps, activeConfigPath, fileName, targetProfilePath);
  assertDeleteConfirmed(deps, fileName, options);
  await deleteProfileFile(deps, fileName, targetProfilePath);

  deps.output.info(`已删除 profile：${fileName}`);
}

export async function handleConfigRename(
  deps: ConfigRenameDependencies,
  oldName: string,
  newName: string,
  options: ConfigCommandOptions = {},
): Promise<void> {
  const profilesDir = resolveProfilesDir(options);
  const activeConfigPath = resolveActiveConfigPath(options);
  const oldProfilePath = resolveTargetProfilePath(deps, profilesDir, oldName);
  const newProfilePath = resolveTargetProfilePath(deps, profilesDir, newName);

  await assertTargetProfileFile(deps, oldName, oldProfilePath);
  const oldProfileRealPath = await assertProfileRealPathInsideProfilesDir(deps, profilesDir, oldName, oldProfilePath);
  await assertProfileDoesNotExist(deps, newName, newProfilePath);
  await assertActiveConfigSymlink(deps, activeConfigPath);

  const activeProfilePath = await readRealPath(deps, activeConfigPath, '读取 active config 目标失败');
  const oldProfileIsActive = activeProfilePath === oldProfileRealPath;

  await linkProfileFileNoClobber(deps, oldName, newName, oldProfilePath, newProfilePath);

  if (oldProfileIsActive) {
    try {
      await replaceActiveSymlink(deps, activeConfigPath, newProfilePath);
    } catch (error: unknown) {
      await cleanupNewProfileAfterRenameFailure(deps, newName, newProfilePath);
      throw error;
    }
  }

  await removeOldProfileAfterRename(deps, oldName, oldProfilePath);
  deps.output.info(`已重命名 profile：${oldName} -> ${newName}`);
  await listConfigAfterRename(deps, options);
}

export async function handleConfigCommand(deps: ConfigCommandDependencies): Promise<void> {
  const result = await handleConfigInteractive(deps);

  if (!result.ok) {
    deps.output.error(result.error.message);
    throw new ConfigCommandError(result.error.code, result.error.message);
  }
}

export async function handleConfigInteractive(
  deps: ConfigInteractiveDependencies,
  options?: ConfigCommandOptions,
): Promise<Result<void>> {
  if (!deps.tty.stdin || !deps.tty.stdout) {
    return err('TTY_REQUIRED', CONFIG_INTERACTIVE_TTY_REQUIRED_MESSAGE);
  }

  const profilesDir = resolveProfilesDir(options);
  const activeConfigPath = resolveActiveConfigPath(options);
  const activeConfigStatResult = await readActiveConfigStat(deps, activeConfigPath);

  if (!activeConfigStatResult.ok) {
    return activeConfigStatResult;
  }

  if (activeConfigStatResult.value.isFile()) {
    return runConfigMigration(deps, profilesDir, activeConfigPath);
  }

  if (activeConfigStatResult.value.isSymbolicLink()) {
    return runInteractiveConfigMenu(deps, toCommandOptions(profilesDir, activeConfigPath));
  }

  return err('COMMAND_FAILED', `${activeConfigPath} 不是普通文件或 symlink`);
}

async function readActiveConfigStat(
  deps: Pick<ConfigInteractiveDependencies, 'fs'>,
  activeConfigPath: string
): Promise<Result<Awaited<ReturnType<ConfigInteractiveDependencies['fs']['lstat']>>>> {
  try {
    return ok(await deps.fs.lstat(activeConfigPath));
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `读取 active config 失败：${messageFromUnknown(error)}`);
  }
}

async function runConfigMigration(
  deps: ConfigInteractiveDependencies,
  profilesDir: string,
  activeConfigPath: string
): Promise<Result<void>> {
  const planResult = await planConfigMigration({
    activeConfigPath,
    profilesDir,
    tty: deps.tty,
    clock: deps.clock
  });

  if (!planResult.ok) {
    return planResult;
  }

  deps.output.info(formatConfigMigrationPlan(planResult.value));

  let confirmed: boolean;
  try {
    confirmed = await deps.prompt.confirm('检测到 active config 是普通文件，确认执行迁移并重启 mihomo.service？', false);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `确认配置迁移失败：${messageFromUnknown(error)}`);
  }

  if (!confirmed) {
    return err('COMMAND_FAILED', '已取消配置迁移，未修改任何文件。');
  }

  return executeConfigMigration(planResult.value, deps);
}

async function runInteractiveConfigMenu(
  deps: ConfigInteractiveDependencies,
  options: ConfigCommandOptions
): Promise<Result<void>> {
  let selectedResult: Result<ConfigInteractiveAction>;

  try {
    selectedResult = await selectFromShortList({
      tty: deps.tty,
      message: '选择 config 操作',
      choices: CONFIG_MENU_CHOICES,
      alternativeCommandText: 'mihomoctl config list/use/add/delete/rename',
      selectPrompt: async (config) => deps.prompt.select(config.message, CONFIG_MENU_CHOICES)
    });
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `选择 config 操作失败：${messageFromUnknown(error)}`);
  }

  if (!selectedResult.ok) {
    return selectedResult;
  }

  switch (selectedResult.value) {
    case 'list':
      return runInteractiveList(deps, options);
    case 'use':
      return runInteractiveUse(deps, options);
    case 'add':
      deps.output.info('添加 profile 需要订阅地址和文件名，请改用 mihomoctl config add <subscriptionUrl> --name <fileName>。');
      return ok(undefined);
    case 'delete':
      deps.output.info('删除 profile 需要明确文件名和确认参数，请改用 mihomoctl config delete <fileName> --yes。');
      return ok(undefined);
    case 'rename':
      deps.output.info('重命名 profile 需要原文件名和新文件名，请改用 mihomoctl config rename <oldName> <newName>。');
      return ok(undefined);
  }
}

async function runInteractiveList(
  deps: ConfigInteractiveDependencies,
  options: ConfigCommandOptions
): Promise<Result<void>> {
  const listConfig = deps.listConfig ?? defaultInteractiveListConfig(deps);

  try {
    await listConfig(options);
    return ok(undefined);
  } catch (error: unknown) {
    return commandErrorResult(error, '显示 config 列表失败');
  }
}

async function runInteractiveUse(
  deps: ConfigInteractiveDependencies,
  options: ConfigCommandOptions
): Promise<Result<void>> {
  const profilesResult = await readSelectableProfiles(deps, options);

  if (!profilesResult.ok) {
    return profilesResult;
  }

  if (profilesResult.value.length === 0) {
    return err('NOT_FOUND', '未找到可用 profile，请先使用 mihomoctl config add <subscriptionUrl> --name <fileName>。');
  }

  let selectedResult: Result<string>;

  try {
    selectedResult = await pickFromLargeList({
      tty: deps.tty,
      message: '选择要启用的 profile',
      choices: profilesResult.value,
      alternativeCommandText: 'mihomoctl config use <fileName>',
      pageSize: 12,
      searchPrompt: async (config) => deps.prompt.search(
        config.message,
        config.source,
        { pageSize: config.pageSize }
      )
    });
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `选择 profile 失败：${messageFromUnknown(error)}`);
  }

  if (!selectedResult.ok) {
    return selectedResult;
  }

  const useConfig = deps.useConfig ?? defaultInteractiveUseConfig(deps);

  try {
    await useConfig(selectedResult.value, options);
    return ok(undefined);
  } catch (error: unknown) {
    return commandErrorResult(error, '切换 profile 失败');
  }
}

async function readSelectableProfiles(
  deps: ConfigInteractiveDependencies,
  options: ConfigCommandOptions
): Promise<Result<readonly PromptChoice<string>[]>> {
  try {
    const result = await listProfiles({
      fs: deps.fs,
      profilesDir: options.dir ?? DEFAULT_PROFILES_DIR,
      activeConfigPath: options.activeConfigPath ?? DEFAULT_ACTIVE_CONFIG_PATH
    });

    return ok(result.profiles.map((profile) => ({
      name: profile.active ? `${profile.name}（当前）` : profile.name,
      value: profile.name
    })));
  } catch (error: unknown) {
    return err('COMMAND_FAILED', `读取 profile 列表失败：${messageFromUnknown(error)}`);
  }
}

function defaultInteractiveListConfig(deps: ConfigInteractiveDependencies): ListConfig {
  return async (options: ConfigCommandOptions) => {
    await handleConfigList(deps, options);
  };
}

function defaultInteractiveUseConfig(deps: ConfigInteractiveDependencies): UseConfig {
  return async (fileName: string, options: ConfigCommandOptions) => {
    await handleConfigUse(deps, fileName, options);
  };
}

function commandErrorResult(error: unknown, prefix: string): Result<void> {
  if (error instanceof ConfigCommandError) {
    return err(error.code, error.message);
  }

  return err('COMMAND_FAILED', `${prefix}：${messageFromUnknown(error)}`);
}

function formatConfigMigrationPlan(plan: ConfigMigrationPlan): string {
  return [
    '迁移计划',
    `active config: ${plan.activeConfigPath}`,
    `备份到: ${plan.backupPath}`,
    `导入到 profile: ${plan.importedProfilePath}`,
    '执行顺序:',
    ...plan.steps.map((step, index) => `${index + 1}. ${formatMigrationStep(step)}`)
  ].join('\n');
}

function formatMigrationStep(step: ConfigMigrationPlan['steps'][number]): string {
  switch (step.kind) {
    case 'backup-active-config':
      return `备份 ${step.source} -> ${step.destination}`;
    case 'import-active-config':
      return `导入 ${step.source} -> ${step.destination}`;
    case 'validate-imported-profile':
      return `校验 ${step.path}`;
    case 'replace-active-symlink':
      return `替换 ${step.activeConfigPath} symlink -> ${step.targetProfilePath}`;
    case 'restart-mihomo-service':
      return `重启 ${step.service}.service`;
    case 'show-status':
      return '显示 status';
  }
}

function toCommandOptions(
  profilesDir: string,
  activeConfigPath: string
): ConfigCommandOptions {
  return {
    dir: profilesDir,
    activeConfigPath
  };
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
  deps: ProfileFileDependencies,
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

async function assertProfileDoesNotExist(
  deps: ProfileFileDependencies,
  fileName: string,
  targetProfilePath: string,
): Promise<void> {
  try {
    await deps.fs.lstat(targetProfilePath);
    fail(deps, 'COMMAND_FAILED', `profile 已存在：${fileName}`);
  } catch (error: unknown) {
    if (error instanceof ConfigCommandError) {
      throw error;
    }

    if (isFileNotFoundError(error)) {
      return;
    }

    fail(deps, 'COMMAND_FAILED', `检查 profile ${fileName} 是否存在失败：${messageFromUnknown(error)}`);
  }
}

async function downloadSubscriptionYaml(
  deps: ConfigAddDependencies,
  subscriptionUrl: string,
): Promise<string> {
  let response: Awaited<ReturnType<FetchPort['fetch']>>;

  try {
    response = await deps.fetch.fetch(subscriptionUrl);
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `下载订阅失败：${messageFromUnknown(error)}`);
  }

  if (!response.ok) {
    fail(deps, 'COMMAND_FAILED', `下载订阅失败：HTTP ${response.status}`);
  }

  try {
    return await response.text();
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `读取订阅内容失败：${messageFromUnknown(error)}`);
  }
}

function normalizeDownloadedYaml(
  deps: ConfigAddDependencies,
  yamlText: string,
): string {
  try {
    return normalizeMihomoConfigYaml(yamlText);
  } catch (error: unknown) {
    fail(deps, 'VALIDATION_FAILED', `mihomo 配置解析失败：${messageFromUnknown(error)}`);
  }
}

async function writeProfileConfig(
  deps: ConfigAddDependencies,
  fileName: string,
  targetProfilePath: string,
  yamlText: string,
): Promise<void> {
  try {
    await deps.fs.writeFile(targetProfilePath, yamlText);
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `保存 profile ${fileName} 失败：${messageFromUnknown(error)}`);
  }
}

async function useAddedProfile(
  deps: ConfigAddDependencies,
  fileName: string,
  options: ConfigCommandOptions,
): Promise<void> {
  const useConfig = deps.useConfig ?? defaultUseConfig(deps);

  try {
    await useConfig(fileName, options);
  } catch (error: unknown) {
    if (error instanceof ConfigCommandError) {
      throw error;
    }

    fail(deps, 'COMMAND_FAILED', `切换 profile 失败：${messageFromUnknown(error)}`);
  }
}

function defaultUseConfig(deps: ConfigAddDependencies): UseConfig {
  return async (fileName: string, options: ConfigCommandOptions) => {
    await handleConfigUse(deps, fileName, options);
  };
}

function toUseOptions(profilesDir: string, options: ConfigCommandOptions): ConfigCommandOptions {
  const useOptions: ConfigCommandOptions = {
    dir: profilesDir
  };

  if (options.activeConfigPath !== undefined) {
    useOptions.activeConfigPath = options.activeConfigPath;
  }

  return useOptions;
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
  deps: ReplaceActiveSymlinkDependencies,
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

async function assertProfileIsNotActive(
  deps: ConfigDeleteDependencies,
  activeConfigPath: string,
  fileName: string,
  targetProfilePath: string,
): Promise<void> {
  const activeProfilePath = await readRealPath(deps, activeConfigPath, '读取 active config 目标失败');
  const targetProfileRealPath = await readRealPath(deps, targetProfilePath, `读取 profile ${fileName} 真实路径失败`);

  if (activeProfilePath === targetProfileRealPath) {
    fail(deps, 'ACTIVE_PROFILE_DELETE_FORBIDDEN', `不能删除当前启用的 profile：${fileName}`);
  }
}

function assertDeleteConfirmed(
  deps: ConfigDeleteDependencies,
  fileName: string,
  options: ConfigDeleteOptions,
): void {
  if (options.yes === true || options.confirmed === true) {
    return;
  }

  fail(deps, 'TTY_REQUIRED', `删除 profile ${fileName} 需要 --yes`);
}

async function deleteProfileFile(
  deps: ConfigDeleteDependencies,
  fileName: string,
  targetProfilePath: string,
): Promise<void> {
  try {
    await deps.fs.rm(targetProfilePath);
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `删除 profile ${fileName} 失败：${messageFromUnknown(error)}`);
  }
}

async function assertProfileRealPathInsideProfilesDir(
  deps: ConfigRenameDependencies,
  profilesDir: string,
  fileName: string,
  profilePath: string,
): Promise<string> {
  const profilesDirRealPath = await readRealPath(deps, profilesDir, '读取 profiles 目录真实路径失败');
  const profileRealPath = await readRealPath(deps, profilePath, `读取 profile ${fileName} 真实路径失败`);

  if (!isInsideDirectory(profilesDirRealPath, profileRealPath)) {
    fail(deps, 'COMMAND_FAILED', `profile 不在 profiles 目录内：${fileName}`);
  }

  return profileRealPath;
}

async function linkProfileFileNoClobber(
  deps: ConfigRenameDependencies,
  oldName: string,
  newName: string,
  oldProfilePath: string,
  newProfilePath: string,
): Promise<void> {
  try {
    await deps.fs.link(oldProfilePath, newProfilePath);
  } catch (error: unknown) {
    if (isFileExistsError(error)) {
      fail(deps, 'COMMAND_FAILED', `profile 已存在：${newName}`);
    }

    fail(deps, 'COMMAND_FAILED', `重命名 profile ${oldName} 到 ${newName} 失败：${messageFromUnknown(error)}`);
  }
}

async function cleanupNewProfileAfterRenameFailure(
  deps: ConfigRenameDependencies,
  newName: string,
  newProfilePath: string,
): Promise<void> {
  try {
    await deps.fs.rm(newProfilePath, { force: true });
  } catch (error: unknown) {
    deps.output.warn(`清理 profile ${newName} 失败：${messageFromUnknown(error)}`);
  }
}

async function removeOldProfileAfterRename(
  deps: ConfigRenameDependencies,
  oldName: string,
  oldProfilePath: string,
): Promise<void> {
  try {
    await deps.fs.rm(oldProfilePath);
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `删除旧 profile ${oldName} 失败：${messageFromUnknown(error)}`);
  }
}

async function listConfigAfterRename(
  deps: ConfigRenameDependencies,
  options: ConfigCommandOptions,
): Promise<void> {
  const listConfig = deps.listConfig ?? defaultListConfig(deps);

  try {
    await listConfig(options);
  } catch (error: unknown) {
    if (error instanceof ConfigCommandError) {
      throw error;
    }

    fail(deps, 'COMMAND_FAILED', `显示 config 列表失败：${messageFromUnknown(error)}`);
  }
}

function defaultListConfig(deps: ConfigRenameDependencies): ListConfig {
  return async (options: ConfigCommandOptions) => {
    await handleConfigList(deps, options);
  };
}

async function readRealPath(
  deps: ProfileRealPathDependencies,
  path: string,
  messagePrefix: string,
): Promise<string> {
  try {
    return await deps.fs.realpath(path);
  } catch (error: unknown) {
    fail(deps, 'COMMAND_FAILED', `${messagePrefix}：${messageFromUnknown(error)}`);
  }
}

function isInsideDirectory(directory: string, target: string): boolean {
  const relativePath = pathPosix.relative(pathPosix.resolve(directory), pathPosix.resolve(target));

  return relativePath === '' || (!relativePath.startsWith('../') && relativePath !== '..' && !pathPosix.isAbsolute(relativePath));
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

function isFileNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }

  const candidate = error as { readonly code?: unknown };

  return candidate.code === 'ENOENT';
}

function isFileExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }

  const candidate = error as { readonly code?: unknown };

  return candidate.code === 'EEXIST';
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
