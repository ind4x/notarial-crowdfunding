const KUBO_CONFIG_STORAGE_KEY = "actechain_kubo_config_v1";
const LOCAL_IPFS_CACHE_STORAGE_KEY = "actechain_ipfs_local_cache_v1";

export interface KuboConfig {
  apiUrl: string;
  gatewayUrl: string;
}

const DEFAULT_KUBO_CONFIG: KuboConfig = {
  apiUrl: "http://127.0.0.1:5001",
  gatewayUrl: "http://127.0.0.1:8080",
};

const inMemoryFallbackCache = new Map<string, string>();

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function getKuboConfig(): KuboConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_KUBO_CONFIG };
  }

  try {
    const raw = window.localStorage.getItem(KUBO_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KUBO_CONFIG };
    const parsed = JSON.parse(raw) as Partial<KuboConfig>;
    return {
      apiUrl:
        typeof parsed.apiUrl === "string" && parsed.apiUrl.trim().length > 0
          ? stripTrailingSlash(parsed.apiUrl)
          : DEFAULT_KUBO_CONFIG.apiUrl,
      gatewayUrl:
        typeof parsed.gatewayUrl === "string" && parsed.gatewayUrl.trim().length > 0
          ? stripTrailingSlash(parsed.gatewayUrl)
          : DEFAULT_KUBO_CONFIG.gatewayUrl,
    };
  } catch {
    return { ...DEFAULT_KUBO_CONFIG };
  }
}

export function saveKuboConfig(next: Partial<KuboConfig>): KuboConfig {
  const current = getKuboConfig();
  const merged: KuboConfig = {
    apiUrl:
      typeof next.apiUrl === "string" && next.apiUrl.trim().length > 0
        ? stripTrailingSlash(next.apiUrl)
        : current.apiUrl,
    gatewayUrl:
      typeof next.gatewayUrl === "string" && next.gatewayUrl.trim().length > 0
        ? stripTrailingSlash(next.gatewayUrl)
        : current.gatewayUrl,
  };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KUBO_CONFIG_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage write errors.
    }
  }
  return merged;
}

export function resetKuboConfig(): KuboConfig {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(KUBO_CONFIG_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
  return { ...DEFAULT_KUBO_CONFIG };
}

export function getIpfsGatewayUrl(cid: string): string {
  const cleanCid = cid.trim().replace(/^ipfs:\/\//i, "");
  const { gatewayUrl } = getKuboConfig();
  return `${gatewayUrl}/ipfs/${cleanCid}`;
}

function readLocalCacheStore(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_IPFS_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalCacheEntry(cid: string, serialized: string): void {
  inMemoryFallbackCache.set(cid, serialized);
  if (typeof window === "undefined") return;
  try {
    const store = readLocalCacheStore();
    store[cid] = serialized;
    window.localStorage.setItem(LOCAL_IPFS_CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Keep entry in memory if localStorage quota is exceeded by large envelopes.
  }
}

function readLocalCacheEntry(cid: string): string | null {
  const mem = inMemoryFallbackCache.get(cid);
  if (mem !== undefined) return mem;
  const store = readLocalCacheStore();
  return typeof store[cid] === "string" ? store[cid] : null;
}

async function computeLocalFallbackCid(serialized: string): Promise<string> {
  const encoded = new TextEncoder().encode(serialized);
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const digest = await window.crypto.subtle.digest("SHA-256", encoded);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return `bafylocal${hex.slice(0, 46)}`;
  }

  let hash = 2166136261;
  for (let i = 0; i < serialized.length; i += 1) {
    hash ^= serialized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `bafylocal${(hash >>> 0).toString(16).padStart(8, "0")}${Date.now().toString(16)}`;
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function checkKuboHealth(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const { apiUrl } = getKuboConfig();

  try {
    const response = await fetchWithTimeout(
      `${apiUrl}/api/v0/id`,
      { method: "POST" },
      2500
    );
    return response.ok;
  } catch {
    return false;
  }
}

export async function uploadJsonToIpfs(obj: unknown): Promise<string> {
  const serialized = JSON.stringify(obj);
  const { apiUrl } = getKuboConfig();

  try {
    const formData = new FormData();
    const blob = new Blob([serialized], { type: "application/json" });
    formData.append("file", blob, "payload.json");

    const response = await fetchWithTimeout(
      `${apiUrl}/api/v0/add?pin=true&cid-version=1`,
      {
        method: "POST",
        body: formData,
      },
      8000
    );

    if (response.ok) {
      const text = await response.text();
      const lastLine = text
        .trim()
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .pop();
      if (lastLine) {
        const parsed = JSON.parse(lastLine) as { Hash?: string };
        if (parsed.Hash && parsed.Hash.trim().length > 0) {
          const cid = parsed.Hash.trim();
          writeLocalCacheEntry(cid, serialized);
          return cid;
        }
      }
    }
  } catch {
    // Fall back to deterministic local offline cache when Kubo daemon is not running.
  }

  const localCid = await computeLocalFallbackCid(serialized);
  writeLocalCacheEntry(localCid, serialized);
  return localCid;
}

export async function fetchJsonFromIpfs<T>(cid: string): Promise<T | null> {
  const cleanCid = cid.trim().replace(/^ipfs:\/\//i, "");
  if (!cleanCid) return null;

  if (cleanCid.startsWith("bafylocal")) {
    const cached = readLocalCacheEntry(cleanCid);
    if (!cached) return null;
    try {
      return JSON.parse(cached) as T;
    } catch {
      return null;
    }
  }

  const { apiUrl, gatewayUrl } = getKuboConfig();

  try {
    const gatewayResp = await fetchWithTimeout(
      `${gatewayUrl}/ipfs/${encodeURIComponent(cleanCid)}`,
      { method: "GET" },
      6000
    );
    if (gatewayResp.ok) {
      return (await gatewayResp.json()) as T;
    }
  } catch {
    // Try Kubo RPC cat endpoint below.
  }

  try {
    const rpcResp = await fetchWithTimeout(
      `${apiUrl}/api/v0/cat?arg=${encodeURIComponent(cleanCid)}`,
      { method: "POST" },
      6000
    );
    if (rpcResp.ok) {
      return (await rpcResp.json()) as T;
    }
  } catch {
    // Fall through to local cache if available.
  }

  const cached = readLocalCacheEntry(cleanCid);
  if (cached) {
    try {
      return JSON.parse(cached) as T;
    } catch {
      return null;
    }
  }

  return null;
}
