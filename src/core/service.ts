import type { ProcessPort, ProcessResult } from './dependencies.js';
import { err, ok, type Result } from './result.js';
import type { ServiceAction } from '../types.js';

const SYSTEMCTL = 'systemctl';
export const MIHOMO_SERVICE = 'mihomo.service';

const ENABLED_STATES = new Set([
  'enabled',
  'enabled-runtime',
  'disabled',
  'static',
  'masked',
  'masked-runtime',
  'generated',
  'transient',
  'indirect',
  'linked',
  'linked-runtime',
  'alias',
  'bad'
]);

const ACTIVE_STATES = new Set([
  'active',
  'reloading',
  'inactive',
  'failed',
  'activating',
  'deactivating',
  'maintenance',
  'unknown'
]);

export interface ServiceStatus {
  service: typeof MIHOMO_SERVICE;
  enabled: boolean;
  active: boolean;
  enabledState: string;
  activeState: string;
}

export interface ServiceCommandResult {
  action: Exclude<ServiceAction, 'status'>;
  command: typeof SYSTEMCTL;
  args: readonly string[];
}

export type ServiceActionResult = ServiceStatus | ServiceCommandResult;

export async function getServiceStatus(process: ProcessPort): Promise<Result<ServiceStatus>> {
  const enabledResult = await readSystemctlState(process, ['is-enabled', MIHOMO_SERVICE], ENABLED_STATES);
  if (!enabledResult.ok) {
    return enabledResult;
  }

  const activeResult = await readSystemctlState(process, ['is-active', MIHOMO_SERVICE], ACTIVE_STATES);
  if (!activeResult.ok) {
    return activeResult;
  }

  return ok({
    service: MIHOMO_SERVICE,
    enabled: enabledResult.value.exitCode === 0 && enabledResult.value.state === 'enabled',
    active: activeResult.value.exitCode === 0 && activeResult.value.state === 'active',
    enabledState: enabledResult.value.state,
    activeState: activeResult.value.state
  });
}

export async function runServiceAction(
  process: ProcessPort,
  action: ServiceAction,
): Promise<Result<ServiceActionResult>> {
  switch (action) {
    case 'status':
      return getServiceStatus(process);
    case 'on':
      return runMappedAction(process, action, ['enable', '--now', MIHOMO_SERVICE]);
    case 'off':
      return runMappedAction(process, action, ['disable', '--now', MIHOMO_SERVICE]);
    case 'restart':
      return runMappedAction(process, action, ['restart', MIHOMO_SERVICE]);
  }
}

async function runMappedAction(
  process: ProcessPort,
  action: Exclude<ServiceAction, 'status'>,
  args: readonly string[],
): Promise<Result<ServiceCommandResult>> {
  const result = await execSystemctl(process, args);
  if (!result.ok) {
    return result;
  }

  if (result.value.exitCode !== 0) {
    return err('COMMAND_FAILED', formatSystemctlFailure(args, result.value));
  }

  return ok({
    action,
    command: SYSTEMCTL,
    args
  });
}

async function execSystemctl(
  process: ProcessPort,
  args: readonly string[],
): Promise<Result<ProcessResult>> {
  try {
    return ok(await process.execFile(SYSTEMCTL, args));
  } catch (error: unknown) {
    return err('COMMAND_FAILED', formatSystemctlThrownFailure(args, error));
  }
}

interface SystemctlStateResult {
  exitCode: number;
  state: string;
}

async function readSystemctlState(
  process: ProcessPort,
  args: readonly string[],
  states: ReadonlySet<string>,
): Promise<Result<SystemctlStateResult>> {
  const result = await execSystemctl(process, args);
  if (!result.ok) {
    return result;
  }

  const state = findRecognizedState(result.value, states);

  if (result.value.exitCode !== 0 && state === undefined) {
    return err('COMMAND_FAILED', formatSystemctlFailure(args, result.value));
  }

  return ok({
    exitCode: result.value.exitCode,
    state: state ?? readPrimaryState(result.value)
  });
}

function findRecognizedState(result: ProcessResult, states: ReadonlySet<string>): string | undefined {
  return findRecognizedStateInText(result.stdout, states) ?? findRecognizedStateInText(result.stderr, states);
}

function findRecognizedStateInText(text: string, states: ReadonlySet<string>): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const state = line.trim().toLowerCase();

    if (states.has(state)) {
      return state;
    }
  }

  return undefined;
}

function readPrimaryState(result: ProcessResult): string {
  return firstNonEmptyLine(result.stdout) ?? 'unknown';
}

function firstNonEmptyLine(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  return undefined;
}

function formatSystemctlFailure(args: readonly string[], result: ProcessResult): string {
  const detail = formatProcessDetail(result);
  return `systemctl ${args.join(' ')} 执行失败：${detail}`;
}

function formatSystemctlThrownFailure(args: readonly string[], error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `systemctl ${args.join(' ')} 执行失败：${detail}`;
}

function formatProcessDetail(result: ProcessResult): string {
  const stderr = result.stderr.trim();
  const stdout = result.stdout.trim();

  if (stderr.length > 0 && stdout.length > 0) {
    return `${stderr}; stdout: ${stdout}`;
  }

  if (stderr.length > 0) {
    return stderr;
  }

  if (stdout.length > 0) {
    return stdout;
  }

  return `exitCode ${result.exitCode}`;
}
