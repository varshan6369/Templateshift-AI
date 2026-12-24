import {
  ALL_PROVIDER_IDS,
  PROVIDER_CATALOG,
  buildOpenAiChatUrl,
  extractBaseUrlHint,
  extractJsonText,
  getProviderStatus,
  rankProvidersForRequest,
  updateProviderHealth,
  type AiProviderId,
  type AiRoutingPreferences,
  type ProviderHealthState,
} from './aiRouter.ts';

export interface ProviderConfigEntry {
  id: AiProviderId;
  configured: boolean;
  keyCount: number;
  apiKeys: string[];
  baseUrl?: string;
  baseUrlHint?: string;
  defaultModel: string;
}

const providerHealthMap = new Map<AiProviderId, ProviderHealthState>();
let providerRoundRobinCursor = 0;

function cleanEnvValue(raw: string | undefined): string {
  return (raw || '').trim().replace(/^['"]|['"]$/g, '');
}

function splitEnvKeys(candidates: Array<string | undefined>, placeholders: string[] = []): string[] {
  const placeholderSet = new Set(placeholders);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const cleaned = cleanEnvValue(raw);
    if (!cleaned || placeholderSet.has(cleaned) || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

export function readConfiguredProviders(): Record<AiProviderId, ProviderConfigEntry> {
  const geminiKeys = splitEnvKeys(
    [
      process.env.GEMINI_API_KEY,
      process.env.GEMINI_API_KEY_FALLBACK,
      process.env.GEMINI_API_KEY_2,
      ...(process.env.GEMINI_API_KEYS ? process.env.GEMINI_API_KEYS.split(/[,\s]+/) : []),
    ],
    ['MY_GEMINI_API_KEY', 'MY_FALLBACK_GEMINI_API_KEY']
  );

  const groqKeys = splitEnvKeys([
    process.env.GROQ_API_KEY,
    ...(process.env.GROQ_API_KEYS ? process.env.GROQ_API_KEYS.split(/[,\s]+/) : []),
  ]);

  const openrouterKeys = splitEnvKeys([
    process.env.OPENROUTER_API_KEY,
    ...(process.env.OPENROUTER_API_KEYS ? process.env.OPENROUTER_API_KEYS.split(/[,\s]+/) : []),
  ]);

  const openaiKeys = splitEnvKeys([
    process.env.OPENAI_API_KEY,
    ...(process.env.OPENAI_API_KEYS ? process.env.OPENAI_API_KEYS.split(/[,\s]+/) : []),
  ]);

  const anthropicKeys = splitEnvKeys([
    process.env.ANTHROPIC_API_KEY,
    ...(process.env.ANTHROPIC_API_KEYS ? process.env.ANTHROPIC_API_KEYS.split(/[,\s]+/) : []),
  ]);

  const localBase = cleanEnvValue(process.env.LOCAL_AI_BASE_URL);
  const localKey = cleanEnvValue(process.env.LOCAL_AI_API_KEY);
  const customBase = cleanEnvValue(process.env.CUSTOM_AI_BASE_URL);
  const customKey = cleanEnvValue(process.env.CUSTOM_AI_API_KEY);

  return {
    gemini: {
      id: 'gemini',
      configured: geminiKeys.length > 0,
      keyCount: geminiKeys.length,
      apiKeys: geminiKeys,
      defaultModel: cleanEnvValue(process.env.GEMINI_MODEL) || PROVIDER_CATALOG.gemini.defaultModel,
    },
    groq: {
      id: 'groq',
      configured: groqKeys.length > 0,
      keyCount: groqKeys.length,
      apiKeys: groqKeys,
      baseUrl: cleanEnvValue(process.env.GROQ_BASE_URL) || 'https://api.groq.com/openai/v1',
      baseUrlHint: extractBaseUrlHint(
        cleanEnvValue(process.env.GROQ_BASE_URL) || 'https://api.groq.com/openai/v1'
      ),
      defaultModel: cleanEnvValue(process.env.GROQ_MODEL) || PROVIDER_CATALOG.groq.defaultModel,
    },
    openrouter: {
      id: 'openrouter',
      configured: openrouterKeys.length > 0,
      keyCount: openrouterKeys.length,
      apiKeys: openrouterKeys,
      baseUrl:
        cleanEnvValue(process.env.OPENROUTER_BASE_URL) || 'https://openrouter.ai/api/v1',
      baseUrlHint: extractBaseUrlHint(
        cleanEnvValue(process.env.OPENROUTER_BASE_URL) || 'https://openrouter.ai/api/v1'
      ),
      defaultModel:
        cleanEnvValue(process.env.OPENROUTER_MODEL) || PROVIDER_CATALOG.openrouter.defaultModel,
    },
    openai: {
      id: 'openai',
      configured: openaiKeys.length > 0,
      keyCount: openaiKeys.length,
      apiKeys: openaiKeys,
      baseUrl: cleanEnvValue(process.env.OPENAI_BASE_URL) || 'https://api.openai.com/v1',
      baseUrlHint: extractBaseUrlHint(
        cleanEnvValue(process.env.OPENAI_BASE_URL) || 'https://api.openai.com/v1'
      ),
      defaultModel: cleanEnvValue(process.env.OPENAI_MODEL) || PROVIDER_CATALOG.openai.defaultModel,
    },
    anthropic: {
      id: 'anthropic',
      configured: anthropicKeys.length > 0,
      keyCount: anthropicKeys.length,
      apiKeys: anthropicKeys,
      baseUrl: cleanEnvValue(process.env.ANTHROPIC_BASE_URL) || 'https://api.anthropic.com',
      baseUrlHint: extractBaseUrlHint(
        cleanEnvValue(process.env.ANTHROPIC_BASE_URL) || 'https://api.anthropic.com'
      ),
      defaultModel:
        cleanEnvValue(process.env.ANTHROPIC_MODEL) || PROVIDER_CATALOG.anthropic.defaultModel,
    },
    local: {
      id: 'local',
      configured: Boolean(localBase),
      keyCount: localBase ? 1 : 0,
      apiKeys: localKey ? [localKey] : [],
      baseUrl: localBase || undefined,
      baseUrlHint: extractBaseUrlHint(localBase),
      defaultModel:
        cleanEnvValue(process.env.LOCAL_AI_MODEL) || PROVIDER_CATALOG.local.defaultModel,
    },
    custom: {
      id: 'custom',
      configured: Boolean(customBase),
      keyCount: customBase ? Math.max(1, customKey ? 1 : 0) : 0,
      apiKeys: customKey ? [customKey] : [],
      baseUrl: customBase || undefined,
      baseUrlHint: extractBaseUrlHint(customBase),
      defaultModel:
        cleanEnvValue(process.env.CUSTOM_AI_MODEL) || PROVIDER_CATALOG.custom.defaultModel,
    },
  };
}

export function getProviderHealthSnapshots() {
  const configs = readConfiguredProviders();
  const now = Date.now();
  return ALL_PROVIDER_IDS.map((id) => {
    const cfg = configs[id];
    const meta = PROVIDER_CATALOG[id];
    const health = providerHealthMap.get(id);
    const status = getProviderStatus(cfg.configured, health, now);
    const cooldownRemainingSec =
      health && health.cooldownUntil > now
        ? Math.max(1, Math.ceil((health.cooldownUntil - now) / 1000))
        : 0;
    return {
      id,
      displayName: meta.displayName,
      envHint: meta.envHint,
      configured: cfg.configured,
      keyCount: cfg.keyCount,
      defaultModel: cfg.defaultModel,
      baseUrlHint: cfg.baseUrlHint,
      costTier: meta.costTier,
      status,
      avgLatencyMs: health?.ewmaLatencyMs ?? null,
      successCount: health?.successCount ?? 0,
      failureCount: health?.failureCount ?? 0,
      cooldownRemainingSec,
      lastErrorKind: health?.lastErrorKind,
      lastModel: health?.lastModel,
    };
  });
}

export function resetProviderHealthState() {
  providerHealthMap.clear();
}

function recordProviderOutcome(
  id: AiProviderId,
  outcome:
    | { ok: true; latencyMs: number; model?: string }
    | { ok: false; err: unknown }
) {
  const prev = providerHealthMap.get(id);
  providerHealthMap.set(id, updateProviderHealth(prev, outcome));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Provider request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function callOpenAiCompatibleProvider(params: {
  providerId: AiProviderId;
  baseUrl: string;
  apiKey?: string;
  model: string;
  systemInstruction: string;
  prompt: string;
  expectJson?: boolean;
  timeoutMs?: number;
  maxTokens?: number;
}): Promise<string> {
  const endpoint = buildOpenAiChatUrl(params.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }
  if (params.providerId === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    headers['X-Title'] = 'TemplateShift AI';
  }

  const body: Record<string, unknown> = {
    model: params.model,
    messages: [
      { role: 'system', content: params.systemInstruction },
      { role: 'user', content: params.prompt },
    ],
    temperature: 0.2,
  };
  if (params.maxTokens) {
    body.max_tokens = params.maxTokens;
  }
  if (params.expectJson && params.providerId !== 'local') {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
    params.timeoutMs ?? 24_000
  );

  const rawText = await res.text();
  if (!res.ok) {
    // Retry once without response_format if a custom OpenAI-compatible server rejects json_object mode
    if (res.status === 400 && body.response_format && /response_format|json_object/i.test(rawText)) {
      delete body.response_format;
      const retryRes = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        },
        params.timeoutMs ?? 24_000
      );
      const retryText = await retryRes.text();
      if (!retryRes.ok) {
        throw new Error(`HTTP ${retryRes.status} from ${params.providerId}: ${retryText.slice(0, 240)}`);
      }
      const parsed = JSON.parse(retryText) as any;
      return String(parsed?.choices?.[0]?.message?.content || '');
    }
    throw new Error(`HTTP ${res.status} from ${params.providerId}: ${rawText.slice(0, 240)}`);
  }

  const parsed = JSON.parse(rawText) as any;
  const content = parsed?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    return content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('');
  }
  return String(content || '');
}

export async function callAnthropicProvider(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
  timeoutMs?: number;
  maxTokens?: number;
}): Promise<string> {
  const endpoint = `${params.baseUrl.replace(/\/+$/, '')}/v1/messages`;
  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: params.model,
        max_tokens: params.maxTokens ?? 4096,
        temperature: 0.2,
        system: params.systemInstruction,
        messages: [{ role: 'user', content: params.prompt }],
      }),
    },
    params.timeoutMs ?? 24_000
  );

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from anthropic: ${rawText.slice(0, 240)}`);
  }
  const parsed = JSON.parse(rawText) as any;
  const blocks = Array.isArray(parsed?.content) ? parsed.content : [];
  return blocks
    .filter((b: any) => b?.type === 'text' && typeof b?.text === 'string')
    .map((b: any) => b.text)
    .join('\n');
}

export interface SmartTaskResult {
  outputText: string;
  providerUsed: AiProviderId;
  modelUsed: string;
  webSources: Array<{ title: string; url: string }>;
  searchFallbackUsed: boolean;
  fallbackNotice?: string;
  attemptedProviders: AiProviderId[];
  geminiRawInteraction?: any;
}

export async function runSmartMultiProviderTask(params: {
  systemInstruction: string;
  prompt: string;
  expectJson?: boolean;
  timeoutMs?: number;
  routing?: Partial<AiRoutingPreferences> | null;
  runGemini: () => Promise<{
    interaction: any;
    modelUsed: string;
    searchFallbackUsed: boolean;
    fallbackNotice?: string;
    webSources?: Array<{ title: string; url: string }>;
  }>;
}): Promise<SmartTaskResult> {
  const configs = readConfiguredProviders();
  const configuredIds = ALL_PROVIDER_IDS.filter((id) => configs[id].configured);

  if (configuredIds.length === 0) {
    throw new Error(
      'No AI provider is configured on the server. Set GEMINI_API_KEY (or GROQ_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, LOCAL_AI_BASE_URL, or CUSTOM_AI_BASE_URL) in Settings > Secrets or your local .env file.'
    );
  }

  const healthObj: Partial<Record<AiProviderId, ProviderHealthState>> = {};
  for (const id of configuredIds) {
    const h = providerHealthMap.get(id);
    if (h) healthObj[id] = h;
  }

  const ordered = rankProvidersForRequest({
    configuredIds,
    healthById: healthObj,
    routing: params.routing,
    roundRobinCursor: providerRoundRobinCursor++,
  });

  if (ordered.length === 0) {
    throw new Error(
      'All configured AI providers are currently disabled in Connect AI settings. Re-enable at least one provider to continue.'
    );
  }

  const attemptedProviders: AiProviderId[] = [];
  const errors: string[] = [];
  const firstCandidate = ordered[0];

  for (const providerId of ordered) {
    attemptedProviders.push(providerId);
    const cfg = configs[providerId];
    const started = Date.now();
    try {
      if (providerId === 'gemini') {
        const res = await params.runGemini();
        const latencyMs = Date.now() - started;
        recordProviderOutcome('gemini', { ok: true, latencyMs, model: res.modelUsed });
        const failoverNote =
          providerId !== firstCandidate
            ? `Smart router switched to ${PROVIDER_CATALOG.gemini.displayName} (${res.modelUsed}) after earlier provider failure.`
            : undefined;
        const notice = [failoverNote, res.fallbackNotice].filter(Boolean).join(' ') || undefined;
        return {
          outputText: String(res.interaction?.output_text || ''),
          providerUsed: 'gemini',
          modelUsed: res.modelUsed,
          webSources: res.webSources || [],
          searchFallbackUsed: res.searchFallbackUsed,
          fallbackNotice: notice,
          attemptedProviders,
          geminiRawInteraction: res.interaction,
        };
      }

      const jsonGuard = params.expectJson
        ? '\n\nIMPORTANT: Return ONLY a valid raw JSON object with no markdown prose before or after it.'
        : '';

      if (providerId === 'anthropic') {
        const text = await callAnthropicProvider({
          baseUrl: cfg.baseUrl || 'https://api.anthropic.com',
          apiKey: cfg.apiKeys[0],
          model: cfg.defaultModel,
          systemInstruction: params.systemInstruction,
          prompt: `${params.prompt}${jsonGuard}`,
          timeoutMs: params.timeoutMs,
        });
        const latencyMs = Date.now() - started;
        recordProviderOutcome('anthropic', { ok: true, latencyMs, model: cfg.defaultModel });
        return {
          outputText: params.expectJson ? extractJsonText(text) : text,
          providerUsed: 'anthropic',
          modelUsed: cfg.defaultModel,
          webSources: [],
          searchFallbackUsed: true,
          fallbackNotice:
            providerId !== firstCandidate
              ? `Switched automatically to ${PROVIDER_CATALOG.anthropic.displayName} (${cfg.defaultModel}).`
              : undefined,
          attemptedProviders,
        };
      }

      // OpenAI-compatible path (groq, openrouter, openai, local, custom)
      const apiKeyCandidates = cfg.apiKeys.length > 0 ? cfg.apiKeys : [undefined];
      let lastKeyErr: unknown;
      let textOut: string | null = null;
      for (const apiKey of apiKeyCandidates) {
        try {
          textOut = await callOpenAiCompatibleProvider({
            providerId,
            baseUrl: cfg.baseUrl || '',
            apiKey,
            model: cfg.defaultModel,
            systemInstruction: params.systemInstruction,
            prompt: `${params.prompt}${jsonGuard}`,
            expectJson: params.expectJson,
            timeoutMs: params.timeoutMs,
          });
          break;
        } catch (keyErr) {
          lastKeyErr = keyErr;
        }
      }
      if (textOut === null) throw lastKeyErr ?? new Error(`Failed calling ${providerId}`);

      const latencyMs = Date.now() - started;
      recordProviderOutcome(providerId, { ok: true, latencyMs, model: cfg.defaultModel });
      return {
        outputText: params.expectJson ? extractJsonText(textOut) : textOut,
        providerUsed: providerId,
        modelUsed: cfg.defaultModel,
        webSources: [],
        searchFallbackUsed: true,
        fallbackNotice:
          providerId !== firstCandidate
            ? `Switched automatically to ${PROVIDER_CATALOG[providerId].displayName} (${cfg.defaultModel}).`
            : undefined,
        attemptedProviders,
      };
    } catch (err) {
      recordProviderOutcome(providerId, { ok: false, err });
      errors.push(`${PROVIDER_CATALOG[providerId].displayName}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(`All enabled AI providers failed. ${errors.join(' | ')}`);
}

export async function probeConfiguredProviders(
  testGeminiFn: () => Promise<{ modelUsed: string }>,
  targetProviderId?: AiProviderId
) {
  const configs = readConfiguredProviders();
  const ids = targetProviderId
    ? ALL_PROVIDER_IDS.filter((id) => id === targetProviderId && configs[id].configured)
    : ALL_PROVIDER_IDS.filter((id) => configs[id].configured);

  const results: Array<{
    id: AiProviderId;
    ok: boolean;
    latencyMs: number;
    modelUsed?: string;
    error?: string;
  }> = [];

  await Promise.all(
    ids.map(async (id) => {
      const cfg = configs[id];
      const started = Date.now();
      try {
        if (id === 'gemini') {
          const r = await testGeminiFn();
          const latencyMs = Date.now() - started;
          recordProviderOutcome('gemini', { ok: true, latencyMs, model: r.modelUsed });
          results.push({ id, ok: true, latencyMs, modelUsed: r.modelUsed });
          return;
        }
        if (id === 'anthropic') {
          await callAnthropicProvider({
            baseUrl: cfg.baseUrl || 'https://api.anthropic.com',
            apiKey: cfg.apiKeys[0],
            model: cfg.defaultModel,
            systemInstruction: 'Reply with OK.',
            prompt: 'Reply OK.',
            timeoutMs: 8_000,
            maxTokens: 12,
          });
          const latencyMs = Date.now() - started;
          recordProviderOutcome('anthropic', { ok: true, latencyMs, model: cfg.defaultModel });
          results.push({ id, ok: true, latencyMs, modelUsed: cfg.defaultModel });
          return;
        }
        await callOpenAiCompatibleProvider({
          providerId: id,
          baseUrl: cfg.baseUrl || '',
          apiKey: cfg.apiKeys[0],
          model: cfg.defaultModel,
          systemInstruction: 'Reply with OK.',
          prompt: 'Reply OK.',
          timeoutMs: 8_000,
          maxTokens: 12,
          expectJson: false,
        });
        const latencyMs = Date.now() - started;
        recordProviderOutcome(id, { ok: true, latencyMs, model: cfg.defaultModel });
        results.push({ id, ok: true, latencyMs, modelUsed: cfg.defaultModel });
      } catch (err) {
        const latencyMs = Date.now() - started;
        recordProviderOutcome(id, { ok: false, err });
        results.push({
          id,
          ok: false,
          latencyMs,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })
  );

  return {
    results,
    providers: getProviderHealthSnapshots(),
  };
}
