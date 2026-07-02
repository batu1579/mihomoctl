import type { OutputPort } from '../core/dependencies.js';
import { DEFAULT_PROXY_GROUP } from '../core/mihomo-api.js';
import { STATUS_PORTS, type ListeningPorts } from '../core/ports.js';
import { buildStatusReport, type StatusDependencies, type StatusItem, type StatusReport } from '../core/status.js';
import type { ReachabilityResult } from '../core/network.js';

export interface StatusCommandDependencies extends StatusDependencies {
  output: OutputPort;
}

export async function handleStatusCommand(deps: StatusCommandDependencies): Promise<void> {
  const report = await buildStatusReport(deps);
  deps.output.info(formatStatusReport(report));
}

export function formatStatusReport(report: StatusReport): string {
  return [
    'mihomo 状态摘要',
    formatService(report.service),
    formatPorts(report.ports),
    formatProfile(report.profile),
    formatProxyGroup(report.proxy),
    formatCurrentProxy(report.proxy),
    formatIpInfo(report.network.ipinfo),
    formatReachability('OpenAI/Codex', report.network.openai),
    formatReachability('Google', report.network.google)
  ].join('\n');
}

function formatService(service: StatusReport['service']): string {
  if (service.state === 'unknown') {
    return `服务：未知（${service.message}）`;
  }

  const enabledText = service.value.enabled ? '已启用' : '未启用';
  const activeText = service.value.active ? '运行中' : '未运行';
  return `服务：${enabledText}（${service.value.enabledState}），${activeText}（${service.value.activeState}）`;
}

function formatPorts(ports: StatusItem<ListeningPorts>): string {
  if (ports.state === 'unknown') {
    return `端口：未知（${ports.message}）`;
  }

  const parts = STATUS_PORTS.map((port) => `${port} ${ports.value[port] ? '监听' : '未监听'}`);
  return `端口：${parts.join('，')}`;
}

function formatProfile(profile: StatusReport['profile']): string {
  if (profile.state === 'unknown') {
    return `当前配置：未知（${profile.message}）`;
  }

  const location = profile.value.activeProfileInProfilesDir ? 'profiles 目录内' : 'profiles 目录外';
  return `当前配置：${profile.value.activeProfilePath}（${location}）`;
}

function formatProxyGroup(proxy: StatusReport['proxy']): string {
  if (proxy.state === 'unknown') {
    return `策略组：${DEFAULT_PROXY_GROUP}`;
  }

  return `策略组：${proxy.value.group}`;
}

function formatCurrentProxy(proxy: StatusReport['proxy']): string {
  if (proxy.state === 'unknown') {
    return `当前节点：未知（${proxy.message}）`;
  }

  return `当前节点：${proxy.value.current}`;
}

function formatIpInfo(ipinfo: StatusReport['network']['ipinfo']): string {
  if (!ipinfo.reachable) {
    return '出口国家：未知（ipinfo 不可达）';
  }

  return `出口国家：${ipinfo.country ?? '未知'}`;
}

function formatReachability(label: string, result: ReachabilityResult): string {
  const text = result.reachable ? '可达' : '不可达';

  if (result.status === undefined) {
    return `${label}：${text}`;
  }

  return `${label}：${text}（HTTP ${result.status}）`;
}
