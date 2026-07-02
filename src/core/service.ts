import type { ProcessPort, ProcessResult } from './dependencies.js';
import { err, ok, type Result } from './result.js';
import type { ServiceAction } from '../types.js';

const SYSTEMCTL = 'systemctl';
export const MIHOMO_SERVICE = 'mihomo.service';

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
  const enabledResult = await execSystemctl(process, ['is-enabled', MIHOMO_SERVICE]);
  if (!enabledResult.ok) {
    return enabledResult;
  }

  const activeResult = await execSystemctl(process, ['is-active', MIHOMO_SERVICE]);
  if (!activeResult.ok) {
    return activeResult;
  }

  const enabledState = readState(enabledResult.value);
  const activeState = readState(activeResult.value);

  return ok({
    service: MIHOMO_SERVICE,
    enabled: enabledResult.value.exitCode === 0 && enabledState === 'enabled',
    active: activeResult.value.exitCode === 0 && activeState === 'active',
    enabledState,
    activeState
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
    const message = error instanceof Error ? error.message : 'systemctl 执行失败';
    return err('COMMAND_FAILED', message);
  }
}

function readState(result: ProcessResult): string {
  return result.stdout.trim() || 'unknown';
}

function formatSystemctlFailure(args: readonly string[], result: ProcessResult): string {
  const detail = result.stderr.trim() || result.stdout.trim() || `exitCode ${result.exitCode}`;
  return `systemctl ${args.join(' ')} 执行失败：${detail}`;
}
