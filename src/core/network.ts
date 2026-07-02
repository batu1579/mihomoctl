import type { FetchPort } from './dependencies.js';

const IPINFO_URL = 'https://ipinfo.io/json';
const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models';
const GOOGLE_URL = 'https://www.google.com';

export interface ReachabilityResult {
  reachable: boolean;
  status?: number;
}

export interface IpInfoCountryResult extends ReachabilityResult {
  country?: string;
}

export interface NetworkStatus {
  ipinfo: IpInfoCountryResult;
  openai: ReachabilityResult;
  google: ReachabilityResult;
}

export async function readNetworkStatus(fetchPort: FetchPort): Promise<NetworkStatus> {
  const ipinfo = await readIpInfoCountry(fetchPort);
  const openai = await checkOpenAiReachability(fetchPort);
  const google = await checkGoogleReachability(fetchPort);

  return {
    ipinfo,
    openai,
    google
  };
}

export async function readIpInfoCountry(fetchPort: FetchPort): Promise<IpInfoCountryResult> {
  try {
    const response = await fetchPort.fetch(IPINFO_URL);
    const base: IpInfoCountryResult = {
      reachable: isHttpReachable(response.status),
      status: response.status
    };

    if (!base.reachable) {
      return base;
    }

    try {
      const payload = await response.json();
      const country = readCountry(payload);

      if (country !== undefined) {
        return {
          ...base,
          country
        };
      }

      return base;
    } catch {
      return base;
    }
  } catch {
    return {
      reachable: false
    };
  }
}

export async function checkOpenAiReachability(fetchPort: FetchPort): Promise<ReachabilityResult> {
  try {
    const response = await fetchPort.fetch(OPENAI_MODELS_URL);
    return {
      reachable: isHttpReachable(response.status) || response.status === 401,
      status: response.status
    };
  } catch {
    return {
      reachable: false
    };
  }
}

export async function checkGoogleReachability(fetchPort: FetchPort): Promise<ReachabilityResult> {
  try {
    const response = await fetchPort.fetch(GOOGLE_URL);
    return {
      reachable: isHttpReachable(response.status),
      status: response.status
    };
  } catch {
    return {
      reachable: false
    };
  }
}

function isHttpReachable(status: number): boolean {
  return status >= 200 && status < 400;
}

function readCountry(payload: unknown): string | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const country = payload.country;
  return typeof country === 'string' && country.length > 0 ? country : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
