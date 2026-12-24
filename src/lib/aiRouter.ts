export type AiProviderId =
  | 'gemini'
  | 'openai'
  | 'groq'
  | 'openrouter'
  | 'anthropic'
  | 'local'
  | 'custom';

export type FallbackStrategy = 'smart' | 'priority' | 'cost' | 'round_robin';

export interface ProviderMeta {
  id: AiProviderId;
  displayName: string;
  envHint: string;
  costTier: 'free' | 'low' | 'standard';
  costRank: number;
  defaultModel: string;
}

export const ALL_PROVIDER_IDS: AiProviderId[] = [
  'gemini',
  'groq',
  'openrouter',
  'openai',
  'anthropic',
  'local',
  'custom',
];

export const PROVIDER_CATALOG: Record<AiProviderId, ProviderMeta> = {
  gemini: {
    id: 'gemini',
    displayName: 'Google Gemini',
    envHint: 'GEMINI_API_KEY',
    costTier: 'free',
    costRank: 1,
    defaultModel: 'gemini-3.1-flash-lite',
  },
  groq: {
    id: 'groq',
    displayName: 'Groq (OpenAI-compatible)',
    envHint: 'GROQ_API_KEY',
    costTier: 'free',
    costRank: 1,
    defaultModel: 'llama-3.3-70b-versatile',
  },
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter',
    envHint: 'OPENROUTER_API_KEY',
    costTier: 'low',
    costRank: 2,
    defaultModel: 'google/gemini-2.5-flash',
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    envHint: 'OPENAI_API_KEY',
    costTier: 'standard',
    costRank: 3,
    defaultModel: 'gpt-4.1-mini',
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic Claude',
    envHint: 'ANTHROPIC_API_KEY',
    costTier: 'standard',
    costRank: 4,
    defaultModel: 'claude-haiku-4-5-20251001',
  },
  local: {
    id: 'local',
    displayName: 'Local Endpoint (Ollama / LM Studio / vLLM)',
    envHint: 'LOCAL_AI_BASE_URL',
    costTier: 'free',
    costRank: 0,
    defaultModel: 'llama3.2',
  },
  custom: {
    id: 'custom',
    displayName: 'Custom OpenAI-Compatible API',
    envHint: 'CUSTOM_AI_BASE_URL',
    costTier: 'low',
    costRank: 2,
    defaultModel: 'default',
  },
};

export interface AiRoutingPreferences {
  strategy: FallbackStrategy;
  providerOrder: AiProviderId[];
  disabledProviders: AiProviderId[];
}

export const DEFAULT_AI_ROUTING: AiRoutingPreferences = {
  strategy: 'smart',
  providerOrder: [...ALL_PROVIDER_IDS],
  disabledProviders: [],
};

export interface ProviderHealthState {
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  ewmaLatencyMs: number | null;
  cooldownUntil: number;
  lastErrorKind?: string;
  lastModel?: string;
  lastUsedAt?: number;
}

export function createInitialHealthState(): ProviderHealthState {
  return {
    successCount: 0,
    failureCount: 0,
    consecutiveFailures: 0,
    ewmaLatencyMs: null,
    cooldownUntil: 0,
  };
}

export function normalizeRoutingPreferences(input?: Partial<AiRoutingPreferences> | null): AiRoutingPreferences {
  const validSet = new Set<AiProviderId>(ALL_PROVIDER_IDS);
  const strategy: FallbackStrategy =
    input?.strategy === 'priority' ||
    input?.strategy === 'cost' ||
    input?.strategy === 'round_robin' ||
    input?.strategy === 'smart'
      ? input.strategy
      : 'smart';

  const incomingOrder = Array.isArray(input?.providerOrder) ? input.providerOrder : [];
  const seen = new Set<AiProviderId>();
  const providerOrder: AiProviderId[] = [];
  for (const id of incomingOrder) {
    if (validSet.has(id) && !seen.has(id)) {
      seen.add(id);
      providerOrder.push(id);
    }
  }
  for (const id of ALL_PROVIDER_IDS) {
    if (!seen.has(id)) {
      providerOrder.push(id);
    }
  }

  const disabledSet = new Set<AiProviderId>();
  if (Array.isArray(input?.disabledProviders)) {
    for (const id of input.disabledProviders) {
      if (validSet.has(id)) disabledSet.add(id);
    }
  }

  return {
    strategy,
    providerOrder,
    disabledProviders: Array.from(disabledSet),
  };
}

export function classifyProviderError(err: unknown): {
  kind: 'auth' | 'quota_daily' | 'rate_limit' | 'timeout' | 'server' | 'not_found' | 'network' | 'bad_request' | 'unknown';
  retryable: boolean;
} {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/401|403|API_KEY_INVALID|invalid.*api.?key|authentication|PERMISSION_DENIED|unauthorized/i.test(msg)) {
    return { kind: 'auth', retryable: true };
  }
  if (/per day|daily|insufficient_quota|billing|credit balance|402/i.test(msg)) {
    return { kind: 'quota_daily', retryable: true };
  }
  if (/429|RESOURCE_EXHAUSTED|rate.?limit|too many requests/i.test(msg)) {
    return { kind: 'rate_limit', retryable: true };
  }
  if (/timeout|timed out|abort|ETIMEDOUT/i.test(msg)) {
    return { kind: 'timeout', retryable: true };
  }
  if (/404|NOT_FOUND|model.*not.*found|deprecated|no longer available/i.test(msg)) {
    return { kind: 'not_found', retryable: true };
  }
  if (/5\d\d|UNAVAILABLE|overloaded|high demand|bad gateway|service unavailable/i.test(msg)) {
    return { kind: 'server', retryable: true };
  }
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|fetch failed|network/i.test(msg)) {
    return { kind: 'network', retryable: true };
  }
  if (/400|INVALID_ARGUMENT|bad request/i.test(msg)) {
    return { kind: 'bad_request', retryable: false };
  }
  return { kind: 'unknown', retryable: true };
}

export function computeProviderCooldownMs(
  errorKind: ReturnType<typeof classifyProviderError>['kind'],
  consecutiveFailures: number
): number {
  const exp = Math.min(4, Math.max(0, consecutiveFailures - 1));
  switch (errorKind) {
    case 'auth':
    case 'quota_daily':
      return 6 * 60 * 60_000; // 6 hours
    case 'not_found':
      return 30 * 60_000; // 30 minutes
    case 'rate_limit':
      return Math.min(5 * 60_000, 30_000 * Math.pow(2, exp));
    case 'timeout':
    case 'server':
    case 'network':
      return Math.min(2 * 60_000, 15_000 * Math.pow(2, exp));
    case 'bad_request':
      return 0;
    default:
      return Math.min(2 * 60_000, 15_000 * Math.pow(2, exp));
  }
}

export function updateProviderHealth(
  prev: ProviderHealthState | undefined,
  outcome:
    | { ok: true; latencyMs: number; model?: string; now?: number }
    | { ok: false; err: unknown; now?: number }
): ProviderHealthState {
  const base = prev ? { ...prev } : createInitialHealthState();
  const now = outcome.now ?? Date.now();

  if (outcome.ok) {
    const safeLatency = Math.max(1, Math.round(outcome.latencyMs));
    base.successCount += 1;
    base.consecutiveFailures = 0;
    base.cooldownUntil = 0;
    base.lastErrorKind = undefined;
    base.lastUsedAt = now;
    if (outcome.model) base.lastModel = outcome.model;
    base.ewmaLatencyMs =
      base.ewmaLatencyMs === null
        ? safeLatency
        : Math.round(base.ewmaLatencyMs * 0.65 + safeLatency * 0.35);
    return base;
  }

  const classified = classifyProviderError(outcome.err);
  base.failureCount += 1;
  base.consecutiveFailures += 1;
  base.lastErrorKind = classified.kind;
  base.lastUsedAt = now;
  const cd = computeProviderCooldownMs(classified.kind, base.consecutiveFailures);
  if (cd > 0) {
    base.cooldownUntil = Math.max(base.cooldownUntil, now + cd);
  }
  return base;
}

export function getProviderStatus(
  configured: boolean,
  health: ProviderHealthState | undefined,
  now = Date.now()
): 'healthy' | 'degraded' | 'cooldown' | 'unconfigured' {
  if (!configured) return 'unconfigured';
  if (!health) return 'healthy';
  if (health.cooldownUntil > now) return 'cooldown';
  if (health.consecutiveFailures > 0) return 'degraded';
  return 'healthy';
}

export function rankProvidersForRequest(params: {
  configuredIds: AiProviderId[];
  healthById: Partial<Record<AiProviderId, ProviderHealthState>>;
  routing?: Partial<AiRoutingPreferences> | null;
  roundRobinCursor?: number;
  now?: number;
}): AiProviderId[] {
  const now = params.now ?? Date.now();
  const routing = normalizeRoutingPreferences(params.routing);
  const configuredSet = new Set(params.configuredIds);
  const disabledSet = new Set(routing.disabledProviders);

  const enabledConfigured = routing.providerOrder.filter(
    (id) => configuredSet.has(id) && !disabledSet.has(id)
  );
  if (enabledConfigured.length === 0) return [];

  const isCooling = (id: AiProviderId) => (params.healthById[id]?.cooldownUntil ?? 0) > now;
  const healthy = enabledConfigured.filter((id) => !isCooling(id));
  const pool = healthy.length > 0 ? [...healthy] : [...enabledConfigured];

  const orderIndex = new Map(routing.providerOrder.map((id, i) => [id, i]));

  if (routing.strategy === 'priority') {
    return pool.sort((a, b) => (orderIndex.get(a) ?? 99) - (orderIndex.get(b) ?? 99));
  }

  if (routing.strategy === 'cost') {
    return pool.sort((a, b) => {
      const ca = PROVIDER_CATALOG[a].costRank;
      const cb = PROVIDER_CATALOG[b].costRank;
      if (ca !== cb) return ca - cb;
      return (orderIndex.get(a) ?? 99) - (orderIndex.get(b) ?? 99);
    });
  }

  if (routing.strategy === 'round_robin') {
    const start = Math.abs(params.roundRobinCursor ?? 0) % pool.length;
    return [...pool.slice(start), ...pool.slice(0, start)];
  }

  // Default: 'smart' — combines latency EWMA, failure penalty, and priority tie-break.
  // Unprobed providers get a neutral optimistic baseline (1200ms) so fast alternatives get sampled cleanly.
  const score = (id: AiProviderId): number => {
    const h = params.healthById[id];
    const baseLatency = h?.ewmaLatencyMs ?? 1200;
    const total = (h?.successCount ?? 0) + (h?.failureCount ?? 0);
    const failRate = total > 0 ? (h?.failureCount ?? 0) / total : 0;
    const streakPenalty = (h?.consecutiveFailures ?? 0) * 2500;
    const ratePenalty = failRate * 1800;
    const priorityBias = (orderIndex.get(id) ?? 0) * 120;
    return baseLatency + streakPenalty + ratePenalty + priorityBias;
  };

  return pool.sort((a, b) => score(a) - score(b));
}

export function extractBaseUrlHint(rawUrl: string | undefined): string | undefined {
  if (!rawUrl || !rawUrl.trim()) return undefined;
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return undefined;
  }
}

export function buildOpenAiChatUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

/** Extracts the first valid JSON object/array string from possibly fenced or conversational LLM text. */
export function extractJsonText(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '{}';
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : trimmed).trim();
  if (
    (candidate.startsWith('{') && candidate.endsWith('}')) ||
    (candidate.startsWith('[') && candidate.endsWith(']'))
  ) {
    return candidate;
  }
  const objStart = candidate.indexOf('{');
  const objEnd = candidate.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    return candidate.slice(objStart, objEnd + 1);
  }
  const arrStart = candidate.indexOf('[');
  const arrEnd = candidate.lastIndexOf(']');
  if (arrStart !== -1 && arrEnd > arrStart) {
    return candidate.slice(arrStart, arrEnd + 1);
  }
  return candidate;
}
