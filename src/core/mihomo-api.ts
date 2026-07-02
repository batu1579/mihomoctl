import type { FetchPort } from './dependencies.js';
import { err, ok, type Result } from './result.js';

export const MIHOMO_PROXIES_URL = 'http://127.0.0.1:9090/proxies';
export const DEFAULT_PROXY_GROUP = '🚀 节点选择';

export interface ProxySelection {
  group: string;
  current: string;
}

export interface SelectableNodes {
  group: string;
  current: string;
  nodes: readonly string[];
}

export interface SwitchNodeInput {
  fetch: FetchPort;
  group?: string;
  node: string;
}

export async function getCurrentProxySelection(
  fetchPort: FetchPort,
  group = DEFAULT_PROXY_GROUP,
): Promise<Result<ProxySelection>> {
  try {
    const response = await fetchPort.fetch(MIHOMO_PROXIES_URL);

    if (response.status < 200 || response.status >= 300) {
      return err('COMMAND_FAILED', `mihomo API /proxies 返回 HTTP ${response.status}`);
    }

    const payload = await response.json();
    const selection = parseProxySelection(payload, group);

    if (selection === undefined) {
      return err('VALIDATION_FAILED', `mihomo API /proxies 中未找到策略组 ${group} 的 now 字段`);
    }

    return ok(selection);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', formatFetchFailure(error));
  }
}

export async function listSelectableNodes(
  fetchPort: FetchPort,
  group = DEFAULT_PROXY_GROUP,
): Promise<Result<SelectableNodes>> {
  try {
    const response = await fetchPort.fetch(MIHOMO_PROXIES_URL);

    if (response.status < 200 || response.status >= 300) {
      return err('COMMAND_FAILED', `mihomo API /proxies 返回 HTTP ${response.status}`);
    }

    const payload = await response.json();
    const nodes = parseSelectableNodes(payload, group);

    if (nodes === undefined) {
      return err('VALIDATION_FAILED', `mihomo API /proxies 中未找到策略组 ${group} 的 now/all 字段`);
    }

    return ok(nodes);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', formatFetchFailure(error));
  }
}

export async function switchNode(input: SwitchNodeInput): Promise<Result<void>> {
  const group = input.group ?? DEFAULT_PROXY_GROUP;
  const url = `${MIHOMO_PROXIES_URL}/${encodeURIComponent(group)}`;

  try {
    const response = await input.fetch.fetch(url, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json'
      },
      body: JSON.stringify({ name: input.node })
    });

    if (response.status < 200 || response.status >= 300) {
      return err('COMMAND_FAILED', `mihomo API /proxies/${group} 返回 HTTP ${response.status}`);
    }

    return ok(undefined);
  } catch (error: unknown) {
    return err('COMMAND_FAILED', formatSwitchFailure(group, error));
  }
}

function parseProxySelection(payload: unknown, group: string): ProxySelection | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const proxies = payload.proxies;
  if (!isRecord(proxies)) {
    return undefined;
  }

  const groupValue = proxies[group];
  if (!isRecord(groupValue)) {
    return undefined;
  }

  const current = groupValue.now;
  if (typeof current !== 'string' || current.length === 0) {
    return undefined;
  }

  return {
    group,
    current
  };
}

function parseSelectableNodes(payload: unknown, group: string): SelectableNodes | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const proxies = payload.proxies;
  if (!isRecord(proxies)) {
    return undefined;
  }

  const groupValue = proxies[group];
  if (!isRecord(groupValue)) {
    return undefined;
  }

  const current = groupValue.now;
  const nodeValues = groupValue.all;
  if (typeof current !== 'string' || current.length === 0 || !isStringArray(nodeValues)) {
    return undefined;
  }

  return {
    group,
    current,
    nodes: [...nodeValues]
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function formatFetchFailure(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `mihomo API /proxies 读取失败：${detail}`;
}

function formatSwitchFailure(group: string, error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `mihomo API /proxies/${group} 切换失败：${detail}`;
}
