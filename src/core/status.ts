import type { FetchPort, FileSystemPort, ProcessPort } from './dependencies.js';
import { getCurrentProxySelection, type ProxySelection } from './mihomo-api.js';
import { readNetworkStatus, type NetworkStatus } from './network.js';
import { readListeningPorts, type ListeningPorts } from './ports.js';
import { listProfiles } from './profiles.js';
import { getServiceStatus, type ServiceStatus } from './service.js';

export interface StatusDependencies {
  process: ProcessPort;
  fetch: FetchPort;
  fs: Pick<FileSystemPort, 'readdir' | 'realpath' | 'lstat'>;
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
  const service = await readServiceStatus(deps.process);
  const ports = await readPortStatus(deps.process);
  const profile = await readProfileStatus(deps.fs);
  const proxy = await readProxyStatus(deps.fetch);
  const network = await readNetworkStatus(deps.fetch);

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

async function readProxyStatus(fetch: FetchPort): Promise<StatusItem<ProxySelection>> {
  const result = await getCurrentProxySelection(fetch);

  if (result.ok) {
    return known(result.value);
  }

  return unknownStatus(`${result.error.code}: ${result.error.message}`);
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
