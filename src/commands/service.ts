import type { AppErrorCode } from '../core/result.js';
import type { OutputPort, ProcessPort, PromptChoice, PromptPort, TtyPort } from '../core/dependencies.js';
import { getServiceStatus, runServiceAction, type ServiceStatus } from '../core/service.js';
import type { ServiceAction } from '../types.js';

type ActionCommand = Exclude<ServiceAction, 'status'>;

export interface ServiceCommandDependencies {
  process: ProcessPort;
  output: OutputPort;
  tty: TtyPort;
  prompt: PromptPort;
}

export class ServiceCommandError extends Error {
  readonly exitCode = 1;

  constructor(
    readonly code: AppErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const SERVICE_ACTION_CHOICES: readonly PromptChoice<ServiceAction>[] = [
  { name: '查看状态', value: 'status', description: '读取 systemctl is-enabled 和 is-active' },
  { name: '开启服务', value: 'on', description: '执行 systemctl enable --now mihomo.service' },
  { name: '关闭服务', value: 'off', description: '执行 systemctl disable --now mihomo.service' },
  { name: '重启服务', value: 'restart', description: '执行 systemctl restart mihomo.service' }
];

const ACTION_SUCCESS_MESSAGES: Record<ActionCommand, string> = {
  on: 'mihomo.service 已开启并设为开机自启',
  off: 'mihomo.service 已关闭并取消开机自启',
  restart: 'mihomo.service 已重启'
};

export async function handleServiceCommand(deps: ServiceCommandDependencies): Promise<void> {
  if (!deps.tty.stdin || !deps.tty.stdout) {
    const message = [
      'TTY_REQUIRED: 非 TTY 环境需要使用明确子命令。',
      '可用的纯 CLI 替代命令：',
      'mihomoctl service status',
      'mihomoctl service on',
      'mihomoctl service off',
      'mihomoctl service restart'
    ].join('\n');

    deps.output.error(message);
    throw new ServiceCommandError('TTY_REQUIRED', message);
  }

  const action = await deps.prompt.select<ServiceAction>('选择 mihomo service 操作', SERVICE_ACTION_CHOICES);
  await handleSelectedAction(deps, action);
}

export async function handleServiceStatus(deps: ServiceCommandDependencies): Promise<void> {
  const result = await getServiceStatus(deps.process);

  if (!result.ok) {
    fail(deps, result.error.code, result.error.message);
  }

  deps.output.info(formatServiceStatus(result.value));
}

export async function handleServiceAction(
  deps: ServiceCommandDependencies,
  action: ActionCommand,
): Promise<void> {
  const result = await runServiceAction(deps.process, action);

  if (!result.ok) {
    fail(deps, result.error.code, result.error.message);
  }

  deps.output.info(ACTION_SUCCESS_MESSAGES[action]);
}

async function handleSelectedAction(
  deps: ServiceCommandDependencies,
  action: ServiceAction,
): Promise<void> {
  if (action === 'status') {
    await handleServiceStatus(deps);
    return;
  }

  await handleServiceAction(deps, action);
}

function formatServiceStatus(status: ServiceStatus): string {
  const enabledText = status.enabled ? '已启用' : '未启用';
  const activeText = status.active ? '运行中' : '未运行';
  return `${status.service} 状态：${enabledText}（${status.enabledState}），${activeText}（${status.activeState}）`;
}

function fail(deps: ServiceCommandDependencies, code: AppErrorCode, message: string): never {
  deps.output.error(`${code}: ${message}`);
  throw new ServiceCommandError(code, message);
}
