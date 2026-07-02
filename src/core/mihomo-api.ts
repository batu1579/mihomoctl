import type { FetchPort } from './dependencies.js';
import { err, ok, type Result } from './result.js';

export const MIHOMO_PROXIES_URL = 'http://127.0.0.1:9090/proxies';
export const DEFAULT_PROXY_GROUP = '🚀 节点选择';

export interface ProxySelection {
  group: string;
  current: string;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatFetchFailure(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `mihomo API /proxies 读取失败：${detail}`;
}
