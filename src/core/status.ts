import type { FetchPort, FileSystemPort, ProcessPort } from './dependencies.js';
import { getCurrentProxySelection, type ProxySelection } from './mihomo-api.js';
import { readNetworkStatus, type NetworkStatus } from './network.js';
import { readListeningPorts, type ListeningPorts } from './ports.js';
import { listProfiles } from './profiles.js';
import { getServiceStatus, type ServiceStatus } from './service.js';

const DEFAULT_STATUS_CHECK_TIMEOUT_MS = 2500;

export interface StatusDependencies {
  process: ProcessPort;
  fetch: FetchPort;
  fs: Pick<FileSystemPort, 'readdir' | 'realpath' | 'lstat'>;
  checkTimeoutMs?: number;
}

export interface ActiveProfileStatus {
  activeProfilePath: string;
  activeProfileInProfilesDir: boolean;
}

export type StatusItem<T> =
  | {
    state: 'known';
    value: T;
  }
  | {
    state: 'unknown';
    message: string;
  };

export interface StatusReport {
  service: StatusItem<ServiceStatus>;
  ports: StatusItem<ListeningPorts>;
  profile: StatusItem<ActiveProfileStatus>;
  proxy: StatusItem<ProxySelection>;
  network: NetworkStatus;
}

export async function buildStatusReport(deps: StatusDependencies): Promise<StatusReport> {
  const timeoutMs = deps.checkTimeoutMs ?? DEFAULT_STATUS_CHECK_TIMEOUT_MS;
  const service = await readServiceStatus(deps.process);
  const ports = await readPortStatus(deps.process);
  const profile = await readProfileStatus(deps.fs);
  const proxy = await readProxyStatus(deps.fetch, timeoutMs);
  const network = await readNetworkStatusWithTimeout(deps.fetch, timeoutMs);

  return {
    service,
    ports,
    profile,
    proxy,
    network
  };
}

function known<T>(value: T): StatusItem<T> {
  return {
    state: 'known',
    value
  };
}

function unknownStatus<T>(message: string): StatusItem<T> {
  return {
    state: 'unknown',
    message
  };
}

async function readServiceStatus(process: ProcessPort): Promise<StatusItem<ServiceStatus>> {
  const result = await getServiceStatus(process);

  if (result.ok) {
    return known(result.value);
  }

  return unknownStatus(`${result.error.code}: ${result.error.message}`);
}

async function readPortStatus(process: ProcessPort): Promise<StatusItem<ListeningPorts>> {
  const result = await readListeningPorts(process);

  if (result.ok) {
    return known(result.value);
  }

  return unknownStatus(`${result.error.code}: ${result.error.message}`);
}

async function readProfileStatus(
  fs: Pick<FileSystemPort, 'readdir' | 'realpath' | 'lstat'>,
): Promise<StatusItem<ActiveProfileStatus>> {
  try {
    const result = await listProfiles({ fs });
    return known({
      activeProfilePath: result.activeProfilePath,
      activeProfileInProfilesDir: result.activeProfileInProfilesDir
    });
  } catch (error: unknown) {
    return unknownStatus(formatUnknownError(error));
  }
}

async function readProxyStatus(fetch: FetchPort, timeoutMs: number): Promise<StatusItem<ProxySelection>> {
  const timedResult = await withTimeout(getCurrentProxySelection(fetch), timeoutMs);

  if (timedResult.timedOut) {
    return unknownStatus(`mihomo API /proxies 读取超时（${timeoutMs}ms）`);
  }

  const result = timedResult.value;

  if (result.ok) {
    return known(result.value);
  }

  return unknownStatus(`${result.error.code}: ${result.error.message}`);
}

async function readNetworkStatusWithTimeout(fetch: FetchPort, timeoutMs: number): Promise<NetworkStatus> {
  const timedResult = await withTimeout(readNetworkStatus(fetch), timeoutMs);

  if (timedResult.timedOut) {
    return createUnreachableNetworkStatus();
  }

  return timedResult.value;
}

function createUnreachableNetworkStatus(): NetworkStatus {
  return {
    ipinfo: {
      reachable: false
    },
    openai: {
      reachable: false
    },
    google: {
      reachable: false
    }
  };
}

type TimeoutResult<T> =
  | {
    timedOut: false;
    value: T;
  }
  | {
    timedOut: true;
  };

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<TimeoutResult<T>> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race<TimeoutResult<T>>([
      operation.then((value) => ({
        timedOut: false,
        value
      })),
      new Promise<TimeoutResult<T>>((resolve) => {
        timeoutId = setTimeout(() => {
          resolve({
            timedOut: true
          });
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
