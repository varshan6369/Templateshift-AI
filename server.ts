import dotenv from 'dotenv';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import {
  createRateLimiter,
  validateFixLeakagePayload,
  validateGroundingPayload,
  validateManifestPayload,
  validateParaphrasePayload,
  validateRewritePayload,
  type SlidingWindowRateLimiter,
} from './src/lib/serverGuards.ts';
import {
  evaluateUnitCandidate,
  findBatchUnitRepairTargets,
  selectRelevantPromptContext,
} from './src/lib/rewriteOptimization.ts';
import {
  getProviderHealthSnapshots,
  probeConfiguredProviders,
  resetProviderHealthState,
  runSmartMultiProviderTask,
} from './src/lib/multiProviderServer.ts';
import { ALL_PROVIDER_IDS, type AiProviderId } from './src/lib/aiRouter.ts';

// Also support .env.local for local setups without overriding existing env vars
dotenv.config({ path: '.env.local' });

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Note: X-Frame-Options is intentionally omitted so embedded workspace previews render properly.
  next();
});

app.use(express.json({ limit: '10mb' }));

// Return clean JSON for malformed or oversized request bodies instead of HTML stack traces
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (!err || typeof err !== 'object') {
    next();
    return;
  }
  const e = err as { type?: string; status?: number };
  if (e.type === 'entity.too.large' || e.status === 413) {
    res.status(413).json({
      error: 'Request payload exceeds the 10 MB limit. Split large chapters or trim oversized excerpts.',
      code: 'payload_too_large',
    });
    return;
  }
  if (e.type === 'entity.parse.failed' || (err instanceof SyntaxError && e.status === 400)) {
    res.status(400).json({
      error: 'Malformed JSON request body.',
      code: 'invalid_json',
    });
    return;
  }
  next(err);
});

const geminiModelCheckLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });
const geminiWriteLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 180 });
const citationLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 45 });

const pruneTimer = setInterval(() => {
  const now = Date.now();
  geminiModelCheckLimiter.prune(now);
  geminiWriteLimiter.prune(now);
  citationLimiter.prune(now);
}, 5 * 60_000);
pruneTimer.unref?.();

function rateLimitMiddleware(limiter: SlidingWindowRateLimiter, label: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const result = limiter.check(clientIp);
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: `Too many ${label} requests from this address. Please wait ${result.retryAfterSec}s and try again.`,
        code: 'rate_limited',
        retryAfterSec: result.retryAfterSec,
      });
      return;
    }
    next();
  };
}

app.use('/api/ai', rateLimitMiddleware(geminiModelCheckLimiter, 'provider check'));
app.use('/api/gemini/models', rateLimitMiddleware(geminiModelCheckLimiter, 'model check'));
app.use('/api/gemini/test', rateLimitMiddleware(geminiModelCheckLimiter, 'connection test'));
app.use('/api/gemini/manifest', rateLimitMiddleware(geminiWriteLimiter, 'manifest'));
app.use('/api/gemini/grounding-summary', rateLimitMiddleware(geminiWriteLimiter, 'evidence'));
app.use('/api/gemini/rewrite-section', rateLimitMiddleware(geminiWriteLimiter, 'rewrite'));
app.use('/api/gemini/fix-leakage', rateLimitMiddleware(geminiWriteLimiter, 'leakage cleanup'));
app.use('/api/gemini/paraphrase-unit', rateLimitMiddleware(geminiWriteLimiter, 'paraphrase'));
app.use('/api/citations', rateLimitMiddleware(citationLimiter, 'citation'));

const ALLOWED_MODEL_RE = /^[a-zA-Z0-9._-]+$/;
const DEFAULT_MODEL = 'gemini-3.1-flash-lite';

const DEPRECATED_MODEL_RE = /^(?:gemini-1\.|gemini-2\.0|gemini-2\.5|gemini-pro$|imagen-)/i;

const CURATED_WRITING_MODELS = [
  { id: 'gemini-3.1-flash-lite', displayName: 'Gemini 3.1 Flash Lite — Ultra Fast Default (Free Tier)', tier: 'free' },
  { id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash Lite — Ultra Fast / Low Cost', tier: 'free' },
  { id: 'gemini-flash-lite-latest', displayName: 'Gemini Flash Lite Latest — Fast Fallback', tier: 'free' },
  { id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash — Balanced Writing', tier: 'free' },
  { id: 'gemini-3-flash-preview', displayName: 'Gemini 3 Flash Preview — Alternative (May Be Slower)', tier: 'free' },
  { id: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen — Alternative Free Tier', tier: 'free' },
  { id: 'gemini-4-argon', displayName: 'Gemini 4 Argon — Higher Accuracy (If on Key)', tier: 'paid' },
  { id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon — Deep Reasoning (If on Key)', tier: 'paid' },
] as const;

const FAILOVER_WRITING_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
  'gemini-4-hydrogen',
] as const;

let rotationCursor = 0;

// Caches Google Search grounding quota exhaustion so subsequent calls stay fast (0ms overhead)
let searchQuotaCooldownUntil = 0;

// Caches rate-limited / overloaded / unavailable models so requests fail over immediately
const modelCooldownUntil = new Map<string, number>();
// Caches exhausted or invalid API keys by slot index (never stores or logs raw keys)
const keyCooldownUntil = new Map<number, number>();

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err || '');
}

function isQuotaOrBillingError(err: unknown): boolean {
  const msg = getErrorMessage(err);
  return /429|402|RESOURCE_EXHAUSTED|quota|rate.?limit|billing|free.?tier/i.test(msg);
}

function isKeyAuthOrQuotaError(err: unknown): boolean {
  const msg = getErrorMessage(err);
  return /401|403|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|429|402|RESOURCE_EXHAUSTED|quota|rate.?limit|billing/i.test(
    msg
  );
}

function isFailoverEligibleError(err: unknown): boolean {
  const msg = getErrorMessage(err);
  return /429|RESOURCE_EXHAUSTED|quota|rate.?limit|503|UNAVAILABLE|high demand|overloaded|404|NOT_FOUND|not found|deprecated|no longer available|timeout|timed out/i.test(
    msg
  );
}

function isExplicitModelQuotaError(err: unknown): boolean {
  const msg = getErrorMessage(err);
  return /rate limit exceeded for model|per day|daily|limit:\s*0|503|high demand|overloaded|404|NOT_FOUND|no longer available/i.test(
    msg
  );
}

function markModelCooldown(modelId: string, err: unknown) {
  const msg = getErrorMessage(err);
  const isDaily = /per day|daily|\d+h\d+m/i.test(msg);
  const ttl = isDaily ? 6 * 60 * 60_000 : 10 * 60_000;
  modelCooldownUntil.set(modelId, Date.now() + ttl);
}

function isModelCoolingDown(modelId: string): boolean {
  const until = modelCooldownUntil.get(modelId);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(modelId);
    return false;
  }
  return true;
}

function markKeyCooldown(keyIdx: number, err: unknown) {
  const msg = getErrorMessage(err);
  const isInvalidOrDaily = /401|403|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|per day|daily/i.test(
    msg
  );
  keyCooldownUntil.set(keyIdx, Date.now() + (isInvalidOrDaily ? 6 * 60 * 60_000 : 10 * 60_000));
}

function isKeyCoolingDown(keyIdx: number): boolean {
  const until = keyCooldownUntil.get(keyIdx);
  if (!until) return false;
  if (Date.now() >= until) {
    keyCooldownUntil.delete(keyIdx);
    return false;
  }
  return true;
}

function getCandidateModels(requestedModel: string, allowModelFailover: boolean): string[] {
  if (!allowModelFailover) return [requestedModel];
  const rotatedPool = [
    ...FAILOVER_WRITING_MODELS.slice(rotationCursor % FAILOVER_WRITING_MODELS.length),
    ...FAILOVER_WRITING_MODELS.slice(0, rotationCursor % FAILOVER_WRITING_MODELS.length),
  ];
  const ordered: string[] = [requestedModel, ...rotatedPool];
  const unique = Array.from(new Set(ordered));
  const healthy = unique.filter((id) => !isModelCoolingDown(id));
  // Bound failover chain to 4 attempts per client so failover stays comfortably inside client timeouts
  return (healthy.length > 0 ? healthy : unique).slice(0, 4);
}

async function runSingleClientWithModelFailover(
  ai: GoogleGenAI,
  requestBody: any,
  opts?: { allowModelFailover?: boolean; timeoutMs?: number }
): Promise<{
  interaction: any;
  modelUsed: string;
  modelFallbackUsed: boolean;
  searchFallbackUsed: boolean;
  fallbackNotice?: string;
}> {
  const allowModelFailover = opts?.allowModelFailover ?? true;
  const timeoutMs = opts?.timeoutMs ?? 22_000;
  const requestedModel = String(requestBody.model || DEFAULT_MODEL);
  const candidates = getCandidateModels(requestedModel, allowModelFailover);
  const hasSearchTool = Array.isArray(requestBody.tools) && requestBody.tools.length > 0;

  let lastError: unknown;

  for (const candidateModel of candidates) {
    const modelFallbackUsed = candidateModel !== requestedModel;
    const baseBody: any = {
      ...requestBody,
      model: candidateModel,
    };

    // Match thinking level safely when failing over onto flash-lite models without overriding 'minimal' speed mode
    if (baseBody.generation_config?.thinking_level) {
      const currentLevel = baseBody.generation_config.thinking_level;
      if (/flash-lite/i.test(candidateModel) && currentLevel === 'low') {
        baseBody.generation_config = { ...baseBody.generation_config, thinking_level: 'minimal' };
      }
    }

    const searchCoolingDown = hasSearchTool && Date.now() < searchQuotaCooldownUntil;
    if (searchCoolingDown) {
      delete baseBody.tools;
    }

    const callWithTimeout = <T,>(promise: Promise<T>, ms = timeoutMs): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Gemini upstream timeout after ${Math.round(ms / 1000)}s`)), ms);
        promise.then(
          (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          }
        );
      });

    const bodyWithStore = { store: false, ...baseBody };
    try {
      const interaction = await callWithTimeout(ai.interactions.create(bodyWithStore));
      if (modelFallbackUsed) {
        const idx = FAILOVER_WRITING_MODELS.indexOf(candidateModel as (typeof FAILOVER_WRITING_MODELS)[number]);
        if (idx >= 0) rotationCursor = idx;
      }
      return {
        interaction,
        modelUsed: candidateModel,
        modelFallbackUsed,
        searchFallbackUsed: searchCoolingDown,
        fallbackNotice: modelFallbackUsed
          ? `Switched automatically from ${requestedModel} to ${candidateModel} because ${requestedModel} was rate-limited or busy.`
          : undefined,
      };
    } catch (err) {
      lastError = err;

      // Immediately rotate to next configured API key if this key itself was rejected
      if (/401|403|API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(getErrorMessage(err))) {
        throw err;
      }

      // If search tools were attached and this isn't obviously a model-wide outage/daily limit, retry same model without tools first
      if (hasSearchTool && !searchCoolingDown && isQuotaOrBillingError(err) && !isExplicitModelQuotaError(err)) {
        searchQuotaCooldownUntil = Date.now() + 10 * 60_000;
        const withoutSearch = { ...bodyWithStore };
        delete withoutSearch.tools;
        try {
          const interaction = await callWithTimeout(ai.interactions.create(withoutSearch));
          return {
            interaction,
            modelUsed: candidateModel,
            modelFallbackUsed,
            searchFallbackUsed: true,
            fallbackNotice: modelFallbackUsed
              ? `Switched automatically from ${requestedModel} to ${candidateModel} because ${requestedModel} was rate-limited or busy.`
              : undefined,
          };
        } catch (retryErr) {
          lastError = retryErr;
          if (allowModelFailover && isFailoverEligibleError(retryErr)) {
            markModelCooldown(candidateModel, retryErr);
            continue;
          }
          throw retryErr;
        }
      }

      if (allowModelFailover && isFailoverEligibleError(err)) {
        markModelCooldown(candidateModel, err);
        continue;
      }

      throw err;
    }
  }

  throw lastError ?? new Error('All configured Gemini models are temporarily unavailable.');
}

async function runInteractionWithFailover(
  aiInput: GoogleGenAI | GoogleGenAI[],
  requestBody: any,
  opts?: { allowModelFailover?: boolean; timeoutMs?: number }
): Promise<{
  interaction: any;
  modelUsed: string;
  modelFallbackUsed: boolean;
  searchFallbackUsed: boolean;
  fallbackNotice?: string;
}> {
  const clients = Array.isArray(aiInput) ? aiInput : [aiInput];
  const indexed = clients.map((client, index) => ({ client, index }));
  const healthy = indexed.filter(({ index }) => !isKeyCoolingDown(index));
  const ordered = healthy.length > 0 ? [...healthy, ...indexed.filter(({ index }) => isKeyCoolingDown(index))] : indexed;

  let lastError: unknown;
  for (const { client, index } of ordered) {
    try {
      const result = await runSingleClientWithModelFailover(client, requestBody, opts);
      if (index > 0) {
        const keyNote = `Switched automatically to fallback API key #${index + 1}.`;
        result.fallbackNotice = result.fallbackNotice ? `${result.fallbackNotice} ${keyNote}` : keyNote;
      }
      return result;
    } catch (err) {
      lastError = err;
      if (clients.length > 1 && isKeyAuthOrQuotaError(err)) {
        markKeyCooldown(index, err);
        continue;
      }
      if (clients.length > 1 && isFailoverEligibleError(err)) {
        markKeyCooldown(index, err);
        continue;
      }
      throw err;
    }
  }

  throw lastError ?? new Error('All configured Gemini API keys failed or exceeded quota.');
}

function getSafeModel(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_MODEL;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80 || !ALLOWED_MODEL_RE.test(trimmed)) {
    return DEFAULT_MODEL;
  }
  return trimmed;
}

function getThinkingConfig(model: string, accuracyMode: unknown): { thinking_level: 'minimal' | 'low' | 'medium' | 'high' } {
  const high = accuracyMode === 'high_precision';
  if (/gemini-4-argon|gemini-4-carbon/i.test(model)) {
    return { thinking_level: high ? 'high' : 'low' };
  }
  if (/flash-lite/i.test(model)) {
    return { thinking_level: high ? 'medium' : 'minimal' };
  }
  return { thinking_level: high ? 'medium' : 'minimal' };
}

function getConfiguredApiKeys(): string[] {
  const rawCandidates = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_FALLBACK,
    process.env.GEMINI_API_KEY_2,
    ...(process.env.GEMINI_API_KEYS ? process.env.GEMINI_API_KEYS.split(/[,\s]+/) : []),
  ];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const raw of rawCandidates) {
    const cleaned = (raw || '').trim().replace(/^['"]|['"]$/g, '');
    if (
      !cleaned ||
      cleaned === 'MY_GEMINI_API_KEY' ||
      cleaned === 'MY_FALLBACK_GEMINI_API_KEY' ||
      seen.has(cleaned)
    ) {
      continue;
    }
    seen.add(cleaned);
    keys.push(cleaned);
  }
  return keys;
}

function getGeminiClients(): GoogleGenAI[] {
  const keys = getConfiguredApiKeys();
  if (keys.length === 0) {
    throw new Error(
      'Gemini API key is not configured. Set GEMINI_API_KEY (and optional GEMINI_API_KEY_FALLBACK) in AI Studio Settings > Secrets, or in a local .env file.'
    );
  }
  return keys.map(
    (apiKey) =>
      new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      })
  );
}

function extractUrlCitations(interaction: any): Array<{ title: string; url: string }> {
  const seen = new Set<string>();
  const out: Array<{ title: string; url: string }> = [];
  for (const step of interaction?.steps ?? []) {
    if (step?.type !== 'model_output') continue;
    for (const block of step?.content ?? []) {
      if (block?.type !== 'text') continue;
      for (const ann of block?.annotations ?? []) {
        if (ann?.type === 'url_citation' && typeof ann?.url === 'string' && !seen.has(ann.url)) {
          seen.add(ann.url);
          out.push({ title: ann.title || ann.url, url: ann.url });
        }
      }
    }
  }
  return out;
}

// Writing-only helpers: SVG / image generation endpoints are intentionally removed.

function parseJsonSafe<T>(rawText: string | undefined, fallback?: T): T {
  const text = (rawText || '').trim();
  if (!text) {
    if (fallback !== undefined) return fallback;
    throw new Error('Model returned an empty response.');
  }
  const fenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(fenced) as T;
  } catch {
    const start = fenced.indexOf('{');
    const end = fenced.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(fenced.slice(start, end + 1)) as T;
    }
    throw new Error('Could not parse structured JSON from model output.');
  }
}

function sendApiError(res: Response, err: unknown) {
  const rawMessage = err instanceof Error ? err.message : 'Unexpected server error.';
  let status = 500;
  let code = 'server_error';
  let friendly = rawMessage;

  if (/not configured|API_KEY_INVALID|401|403|PERMISSION_DENIED/i.test(rawMessage)) {
    status = 401;
    code = 'invalid_key';
    friendly =
      'API connection could not be verified. Set GEMINI_API_KEY in AI Studio Settings > Secrets or in your local .env file, then restart.';
  } else if (/rate.?limit|per day|RESOURCE_EXHAUSTED|429/i.test(rawMessage)) {
    status = 429;
    code = 'rate_limited';
    friendly =
      'Rate limit reached for the selected model. Switch to Gemini 3 Flash or Gemini 3.1 Flash Lite in Connect AI and retry.';
  } else if (/billing|paid|quota/i.test(rawMessage)) {
    status = 402;
    code = 'billing_required';
    friendly =
      'This model requires a billing-enabled Gemini API key. Switch to a Free Tier writing model like Gemini 3 Flash or Gemini 4 Hydrogen in Connect AI.';
  } else if (/503|UNAVAILABLE|high demand|overloaded/i.test(rawMessage)) {
    status = 503;
    code = 'service_unavailable';
    friendly = 'This model is temporarily busy. Please try again in a moment or switch to Gemini 3.1 Flash Lite.';
  } else if (/timeout|timed out/i.test(rawMessage)) {
    status = 504;
    code = 'upstream_timeout';
    friendly = 'The AI service took too long to respond on this batch. Retrying automatically or lowering concurrency may help.';
  } else if (/404|NOT_FOUND|deprecated|no longer available|not found/i.test(rawMessage)) {
    status = 404;
    code = 'model_unavailable';
    friendly = 'The selected model is unavailable on this key. Pick another model in Connect AI.';
  } else if (/400|INVALID_ARGUMENT/i.test(rawMessage)) {
    status = 400;
    code = 'bad_request';
  }

  res.status(status).json({ error: friendly, code });
}

// Lightweight health check (no secrets exposed)
app.get('/api/health', (_req: Request, res: Response) => {
  const healthyModels = FAILOVER_WRITING_MODELS.filter((id) => !isModelCoolingDown(id));
  const keys = getConfiguredApiKeys();
  const providers = getProviderHealthSnapshots();
  const configuredProviders = providers.filter((p) => p.configured).map((p) => p.id);
  res.json({
    ok: true,
    configured: configuredProviders.length > 0,
    keyCount: keys.length,
    healthyModelCount: healthyModels.length,
    providerCount: configuredProviders.length,
    configuredProviders,
  });
});

// Public multi-provider status & smart health snapshot (NEVER returns API keys)
app.get('/api/ai/providers', (_req: Request, res: Response) => {
  res.json({ providers: getProviderHealthSnapshots() });
});

app.post('/api/ai/reset-health', (_req: Request, res: Response) => {
  resetProviderHealthState();
  modelCooldownUntil.clear();
  keyCooldownUntil.clear();
  res.json({ ok: true, providers: getProviderHealthSnapshots() });
});

app.post('/api/ai/test', async (req: Request, res: Response) => {
  try {
    const requestedModel = getSafeModel(req.body?.model);
    const rawProvider = req.body?.providerId;
    if (
      rawProvider !== undefined &&
      (typeof rawProvider !== 'string' || !ALL_PROVIDER_IDS.includes(rawProvider as AiProviderId))
    ) {
      res.status(400).json({ error: 'Unknown AI provider ID.', code: 'bad_request' });
      return;
    }
    const targetProvider = rawProvider as AiProviderId | undefined;
    const probed = await probeConfiguredProviders(async () => {
      const clients = getGeminiClients();
      const { modelUsed } = await runInteractionWithFailover(
        clients,
        {
          model: requestedModel,
          input: 'Reply with the single word OK.',
          generation_config: getThinkingConfig(requestedModel, 'balanced'),
          store: false,
        },
        { timeoutMs: 8_000 }
      );
      return { modelUsed };
    }, targetProvider);
    res.json({
      ok: true,
      results: probed.results.map((r) => ({
        id: r.id,
        ok: r.ok,
        latencyMs: r.latencyMs,
        model: r.modelUsed,
        modelUsed: r.modelUsed,
        message: r.ok
          ? `Connected (${r.modelUsed || 'default'}) in ${r.latencyMs}ms.`
          : r.error || 'Provider check failed.',
        error: r.error,
      })),
      providers: probed.providers,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// 1. Test connection & dynamically list available models via ai.models.list()
app.post('/api/gemini/models', async (req: Request, res: Response) => {
  try {
    const model = getSafeModel(req.body?.model);
    const clients = getGeminiClients();

    const byId = new Map<string, { id: string; displayName: string; tier: 'free' | 'paid' | 'unknown'; isImageModel: boolean }>();
    for (const c of CURATED_WRITING_MODELS) {
      byId.set(c.id, {
        id: c.id,
        displayName: c.displayName,
        tier: c.tier,
        isImageModel: false,
      });
    }

    // Attempt live model discovery from the API across configured keys
    for (const ai of clients) {
      try {
        const pager = await ai.models.list();
        for await (const m of pager as any) {
          const rawName: string = String(m?.name || m?.id || '');
          const id = rawName.replace(/^models\//, '');
          if (!id || DEPRECATED_MODEL_RE.test(id)) continue;
          if (!/gemini/i.test(id)) continue;
          if (/embedding|tts|transcribe|live|audio|omni|lyria|decision|genie|image|nano-banana|imagen/i.test(id)) continue;
          if (!byId.has(id)) {
            byId.set(id, {
              id,
              displayName: m?.displayName || id,
              tier: /neon|carbon|argon/i.test(id) ? 'paid' : 'unknown',
              isImageModel: false,
            });
          }
        }
        break;
      } catch {
        // Try next key or fall back smoothly to curated defaults
      }
    }

    // Verify the active writing model works (fail over across models and keys automatically)
    const { modelUsed, modelFallbackUsed, fallbackNotice } = await runInteractionWithFailover(
      clients,
      {
        model,
        input: 'Reply READY',
        generation_config: { thinking_level: /flash-lite/i.test(model) ? 'minimal' : 'low' },
        store: false,
      },
      { timeoutMs: 8_000 }
    );

    res.json({
      ok: true,
      model: modelUsed,
      modelFallbackUsed,
      fallbackNotice,
      message: modelFallbackUsed ? `Connected via ${modelUsed} (${model} busy)` : `Connected (${modelUsed})`,
      models: Array.from(byId.values()),
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// Backwards-compatible quick test endpoint
app.post('/api/gemini/test', async (req: Request, res: Response) => {
  try {
    const model = getSafeModel(req.body?.model);
    const clients = getGeminiClients();
    const { modelUsed, modelFallbackUsed, fallbackNotice } = await runInteractionWithFailover(
      clients,
      {
        model,
        input: 'Reply READY',
        generation_config: { thinking_level: /flash-lite/i.test(model) ? 'minimal' : 'low' },
        store: false,
      },
      { timeoutMs: 8_000 }
    );
    res.json({
      ok: true,
      model: modelUsed,
      modelFallbackUsed,
      fallbackNotice,
      message: modelFallbackUsed ? `Connected via ${modelUsed} (${model} busy)` : `Connected (${modelUsed})`,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// 2. Step 1: Build Preservation Lock Manifest
app.post('/api/gemini/manifest', async (req: Request, res: Response) => {
  try {
    const model = getSafeModel(req.body?.model);
    const validated = validateManifestPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, code: 'bad_request' });
      return;
    }
    const {
      fileName,
      newTopicTitle,
      quickDetectedNames,
      headerPreview,
      footerPreview,
      sections,
      sampleUnits,
    } = validated.value;
    const accuracyMode = req.body?.accuracyMode;

    const systemInstruction =
      'You are a meticulous academic document auditor. Preserve every institutional name, person name, degree, year, and header/footer string verbatim as written in the source template. Do not invent names.';
    const prompt = [
      `Analyze this academic template "${fileName}" that must be adapted to the NEW topic: "${newTopicTitle}".`,
      `Return strictly valid JSON with:`,
      `- oldTopicSummary: concise 1-2 sentence summary of the old template's topic.`,
      `- bannedOldTopicTerms: 15-35 topic-specific keywords, abbreviations, and old citations/authors that MUST be completely purged.`,
      `- lockedEntities: EVERY institution name, university, college, department, address, degree, academic year, guide name, dean name, student/author name, family acknowledgement name, and header/footer text that must stay 100% EXACT.`,
      `- placeholdersNeeded: sections with primary participant data, collected survey results, interview quotes, ethics certificates, or signature scans from the old study.`,
      ``,
      `Headers: ${JSON.stringify(headerPreview)}`,
      `Footers: ${JSON.stringify(footerPreview)}`,
      `Pre-detected names: ${JSON.stringify(quickDetectedNames)}`,
      `Sections: ${JSON.stringify(sections)}`,
      `Document text sample: ${JSON.stringify(sampleUnits)}`,
    ].join('\n');

    const smartRes = await runSmartMultiProviderTask({
      systemInstruction,
      prompt,
      expectJson: true,
      routing: req.body?.routing,
      runGemini: async () => {
        const clients = getGeminiClients();
        return runInteractionWithFailover(clients, {
          model,
          input: prompt,
          generation_config: getThinkingConfig(model, accuracyMode),
          system_instruction: systemInstruction,
          response_format: {
            type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            oldTopicSummary: { type: 'string' },
            bannedOldTopicTerms: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  term: { type: 'string' },
                  category: {
                    type: 'string',
                    enum: ['keyword', 'abbreviation', 'old_citation', 'old_title'],
                  },
                },
                required: ['term', 'category'],
              },
            },
            lockedEntities: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  value: { type: 'string' },
                  category: {
                    type: 'string',
                    enum: [
                      'institution',
                      'university',
                      'department',
                      'address',
                      'degree',
                      'year',
                      'person_guide',
                      'person_author',
                      'person_official',
                      'person_family',
                      'header_footer',
                      'other',
                    ],
                  },
                },
                required: ['value', 'category'],
              },
            },
            placeholdersNeeded: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  sectionId: { type: 'string' },
                  pageNumber: { type: 'number' },
                  label: { type: 'string' },
                  reason: { type: 'string' },
                  kind: {
                    type: 'string',
                    enum: ['primary_data', 'participant_quote', 'ethics_certificate', 'signature_scan'],
                  },
                },
                required: ['sectionId', 'pageNumber', 'label', 'reason', 'kind'],
              },
            },
          },
          required: ['oldTopicSummary', 'bannedOldTopicTerms', 'lockedEntities', 'placeholdersNeeded'],
        },
      },
      store: false,
        });
      },
    });

    const { outputText, modelUsed, providerUsed, fallbackNotice, attemptedProviders } = smartRes;
    const parsed = parseJsonSafe<any>(outputText);

    res.json({
      manifest: {
        oldTopicSummary: parsed.oldTopicSummary || '',
        bannedTerms: (parsed.bannedOldTopicTerms || [])
          .filter((b: any) => b.term && b.term.trim().length >= 2)
          .map((b: any, idx: number) => ({
            id: `ban-${idx + 1}`,
            term: b.term.trim(),
            category: b.category || 'keyword',
            active: true,
          })),
        lockedEntities: (parsed.lockedEntities || [])
          .filter((e: any) => e.value && e.value.trim().length >= 2)
          .map((e: any, idx: number) => ({
            id: `lock-${idx + 1}`,
            value: e.value.trim(),
            category: e.category || 'other',
            locked: true,
          })),
        placeholdersNeeded: (parsed.placeholdersNeeded || []).map((p: any, idx: number) => ({
          id: `ph-${idx + 1}`,
          sectionId: p.sectionId || 'sec-1',
          pageNumber: Number(p.pageNumber) || 1,
          label: p.label || 'Review required',
          reason: p.reason || '',
          kind: p.kind || 'primary_data',
        })),
      },
      modelUsed,
      providerUsed,
      fallbackNotice,
      attemptedProviders,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// 3. Step 2: Mandatory Pre-Rewrite Evidence Sheet (works with uploaded papers OR live web research)
app.post('/api/gemini/grounding-summary', async (req: Request, res: Response) => {
  try {
    const model = getSafeModel(req.body?.model);
    const validated = validateGroundingPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, code: 'bad_request' });
      return;
    }
    const {
      accuracyMode,
      enableSearchGrounding,
      topic,
      searchMore,
    } = req.body ?? {};
    const { references, excludeTitles } = validated.value;

    const hasRefs = references.length > 0;
    const refBlocks = hasRefs
      ? references
          .map(
            (r, idx) =>
              `--- Uploaded Reference ${idx + 1}: ${r.name} (primary: ${r.isPrimary}) ---\n${r.text}`
          )
          .join('\n\n')
      : '';

    const prompt = [
      `Build a structured, student-friendly EVIDENCE SHEET for: "${String(topic?.title || '')}".`,
      topic?.population ? `Target population/setting: ${topic.population}` : '',
      topic?.notes ? `Author notes: ${topic.notes}` : '',
      `Citation style: ${topic?.citationStyle || 'Auto-match'}.`,
      searchMore
        ? `Find 4–6 ADDITIONAL distinct verifiable sources. Exclude these already-listed sources: ${JSON.stringify(excludeTitles || [])}.`
        : '',
      hasRefs
        ? `Extract 5–10 structured Evidence Cards PRIORITIZING exact findings, statistics, sample sizes, authors, years, and citations directly from these uploaded files:\n${refBlocks}`
        : `NO research papers were uploaded. Search the live web for 5–8 REAL, verifiable peer-reviewed studies or official bodies (WHO, CDC, PubMed/PMC, government reports, textbooks) with exact reported statistics, sample sizes, authors, years, journal/organization, and real source URLs.`,
      `Strict rules:`,
      `- NEVER invent citations, DOIs, journal volumes, author names, or fake primary survey data.`,
      `- If a local/site-specific stat is unavailable, explicitly write "[Verify local figure]".`,
      `Return valid JSON with evidenceCards[], keyFacts[], citations[], and searchQueriesUsed[].`,
    ]
      .filter(Boolean)
      .join('\n\n');

    // Reserve slow live web search for no-reference extraction or explicit "Search More Sources"
    const useSearch = Boolean(enableSearchGrounding) && (!hasRefs || Boolean(searchMore));
    const tools = useSearch ? [{ type: 'google_search' as const }] : undefined;

    const systemInstruction =
      'You are a rigorous university research librarian. Every Evidence Card must cite a real uploaded file or a verified web/peer-reviewed source. Never fabricate DOIs, author lists, or statistics.';
    const smartRes = await runSmartMultiProviderTask({
      systemInstruction,
      prompt,
      expectJson: true,
      routing: req.body?.routing,
      runGemini: async () => {
        const clients = getGeminiClients();
        const r = await runInteractionWithFailover(clients, {
          model,
          input: prompt,
          tools,
          generation_config: getThinkingConfig(model, accuracyMode),
          system_instruction: systemInstruction,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                evidenceCards: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      keyFact: { type: 'string' },
                      sampleOrStat: { type: 'string' },
                      authorYear: { type: 'string' },
                      journalOrSource: { type: 'string' },
                      citationText: { type: 'string' },
                      url: { type: 'string' },
                      sourceType: {
                        type: 'string',
                        enum: ['uploaded_paper', 'web_search', 'guideline'],
                      },
                      verified: { type: 'boolean' },
                    },
                    required: ['keyFact', 'authorYear', 'journalOrSource', 'citationText', 'sourceType', 'verified'],
                  },
                },
                keyFacts: { type: 'array', items: { type: 'string' } },
                citations: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      citationText: { type: 'string' },
                      sourceName: { type: 'string' },
                      url: { type: 'string' },
                      verified: { type: 'boolean' },
                    },
                    required: ['title', 'citationText', 'sourceName', 'verified'],
                  },
                },
                searchQueriesUsed: { type: 'array', items: { type: 'string' } },
              },
              required: ['evidenceCards', 'keyFacts', 'citations', 'searchQueriesUsed'],
            },
          },
          store: false,
        });
        return { ...r, webSources: extractUrlCitations(r.interaction) };
      },
    });

    const { outputText, modelUsed, providerUsed, searchFallbackUsed, fallbackNotice, webSources, attemptedProviders } = smartRes;
    const parsed = parseJsonSafe<any>(outputText);

    const evidenceCards = (parsed.evidenceCards || []).map((c: any, idx: number) => ({
      id: `ev-${Date.now()}-${idx + 1}`,
      keyFact: String(c.keyFact || '').trim(),
      sampleOrStat: c.sampleOrStat ? String(c.sampleOrStat).trim() : '',
      authorYear: String(c.authorYear || '').trim(),
      journalOrSource: String(c.journalOrSource || '').trim(),
      citationText: String(c.citationText || '').trim(),
      url: c.url && /^https?:\/\//i.test(c.url) ? String(c.url) : undefined,
      sourceType: c.sourceType || (hasRefs ? 'uploaded_paper' : 'guideline'),
      included: true,
      verified: searchFallbackUsed ? false : Boolean(c.verified),
    }));

    res.json({
      grounding: {
        evidenceCards,
        keyFacts: parsed.keyFacts || evidenceCards.map((e: any) => e.keyFact),
        citations: (parsed.citations || []).map((c: any, idx: number) => ({
          id: `cit-${Date.now()}-${idx + 1}`,
          title: c.title,
          citationText: c.citationText,
          sourceName: c.sourceName,
          url: c.url && /^https?:\/\//i.test(c.url) ? c.url : undefined,
          verified: searchFallbackUsed ? false : Boolean(c.verified),
        })),
        searchQueriesUsed: parsed.searchQueriesUsed || [],
        webSources,
      },
      searchFallbackUsed,
      modelUsed,
      providerUsed,
      fallbackNotice,
      attemptedProviders,
      note: searchFallbackUsed
        ? 'Live Google Search quota is unavailable on this key right now, so these cards were prepared without live web lookup. Verify citations and local statistics before final submission.'
        : undefined,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// Shared model-agnostic scholarly writing style rules applied uniformly across any selected or failover model.
const WRITING_STYLE_DIRECTIVES: Record<string, string> = {
  scholarly_natural:
    'Write in natural, clear, domain-authentic scholarly prose. Vary sentence length and clause structure organically; prefer concrete verbs and direct claims over inflated phrasing; avoid repetitive filler transitions (e.g., "In today\'s rapidly evolving landscape", "It is crucial to note", "delve into", "tapestry", "underscore the importance of"). Paraphrase concepts originally from source material rather than copying reference phrasing verbatim, and cite sources accurately.',
  dissertation_formal:
    'Write in formal peer-reviewed thesis/dissertation prose with measured academic register, clear paragraph topic sentences, precise disciplinary terminology, varied syntax, and no clichéd filler transitions. Paraphrase all source findings originally with accurate attribution.',
  concise_technical:
    'Write in crisp, direct technical-academic prose. Favor short, information-dense sentences, active phrasing where appropriate, exact definitions, and zero hedging clutter or repetitive transitions. Paraphrase source material originally.',
  clear_accessible:
    'Write in lucid, well-paced academic prose accessible to an interdisciplinary committee. Keep terminology accurate while structuring arguments cleanly with natural sentence rhythm, plain transitions, and original paraphrasing.',
};

function sanitizeCustomStylePrompt(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, 1200);
}

function buildScholarlySystemInstruction(
  baseRole: string,
  topic: { writingStyle?: unknown; customStylePrompt?: unknown } | undefined
): string {
  const styleKey =
    typeof topic?.writingStyle === 'string' && topic.writingStyle in WRITING_STYLE_DIRECTIVES
      ? topic.writingStyle
      : 'scholarly_natural';
  const styleDirective = WRITING_STYLE_DIRECTIVES[styleKey];
  const customNote = sanitizeCustomStylePrompt(topic?.customStylePrompt);

  return [
    baseRole,
    `WRITING STYLE STANDARD (applies identically regardless of model): ${styleDirective}`,
    customNote
      ? `AUTHOR STYLE PREFERENCES (apply only to tone, clarity, terminology, and spelling; never override locked entities, citation accuracy, or primary-data integrity): ${customNote}`
      : '',
    'INTEGRITY RULE: Never fabricate citations, DOIs, participant counts, survey results, p-values, or quotes; always paraphrase reference text originally rather than copying sentences verbatim.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

// 4. Step 3 & Step 4: Section-by-Section Content Replacement (supports rewrite, shorten, more_formal)
app.post('/api/gemini/rewrite-section', async (req: Request, res: Response) => {
  try {
    const model = getSafeModel(req.body?.model);
    const validated = validateRewritePayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, code: 'bad_request' });
      return;
    }
    const {
      accuracyMode,
      enableSearchGrounding,
      rewriteMode,
      sectionTitle,
      sectionKind,
      topic,
    } = req.body ?? {};
    const {
      lockedEntities,
      bannedTerms,
      evidenceCards,
      referenceExcerpts,
      userDataNote,
      units,
    } = validated.value;

    const isPrimaryResults = sectionKind === 'results_primary_data';

    const isStrictLength = rewriteMode !== 'shorten';
    const unitsWithBounds = units.map((u: any) => {
      const wc = Number(u.wordCount) || String(u.text || '').trim().split(/\s+/).filter(Boolean).length;
      if (isStrictLength && wc >= 8) {
        return {
          ...u,
          targetWordMin: Math.max(1, Math.floor(wc * 0.9)),
          targetWordMax: Math.ceil(wc * 1.1),
        };
      }
      return u;
    });

    const modeDirective =
      rewriteMode === 'shorten'
        ? 'ACTION MODE: SHORTEN — Make each unit approximately 20–30% more concise while keeping every locked name, citation, and core academic meaning intact.'
        : rewriteMode === 'more_formal'
        ? 'ACTION MODE: MORE FORMAL — Elevate vocabulary, tone, and academic register to formal thesis/publication prose while staying strictly within ±10% of each unit wordCount (targetWordMin–targetWordMax) and preserving exact citations.'
        : 'ACTION MODE: REWRITE — Strictly stay within ±10% of each unit wordCount (use targetWordMin–targetWordMax when provided) so page density, margins, and pagination stay intact. Keep headings as headings and list/bullet items as list/bullet items.';

    const approvedEvidence = Array.isArray(evidenceCards)
      ? evidenceCards.filter((c: any) => c.included)
      : [];

    const {
      relevantLockedEntities,
      relevantBannedTerms,
      relevantEvidenceCards,
    } = selectRelevantPromptContext({
      units,
      lockedEntities,
      bannedTerms,
      evidenceCards: approvedEvidence,
      sectionKind,
    });

    const evidenceText =
      relevantEvidenceCards.length > 0
        ? relevantEvidenceCards
            .map(
              (c: any, idx: number) =>
                `[${idx + 1}] ${c.keyFact}${c.sampleOrStat ? ` | Stat: ${c.sampleOrStat}` : ''} | ${c.authorYear} (${c.journalOrSource}) | Citation: ${c.citationText}`
            )
            .join('\n')
        : 'None approved yet.';

    const refText =
      Array.isArray(referenceExcerpts) && referenceExcerpts.length > 0
        ? referenceExcerpts
            .map((r: any) => `[${r.isPrimary ? 'PRIMARY' : 'REF'} · ${r.fileName}]\n${r.text}`)
            .join('\n\n')
        : 'None supplied.';

    const prompt = [
      modeDirective,
      `STRICT ANTI-HALLUCINATION RULES: NEVER invent or alter numbers, percentages, p-values, sample sizes (n=...), dates, years, statistics, citations, or participant quotes. If a required figure is not in the Approved Evidence Sheet, user data note, uploaded reference excerpts, or original locked text, insert "[Verify local figure]" or "[Insert your verified data]" instead of guessing.`,
      `NEW topic: "${String(topic?.title || '')}".`,
      topic?.population ? `Target population/setting: ${topic.population}` : '',
      topic?.notes ? `Author notes: ${topic.notes}` : '',
      `Citation style: ${topic?.citationStyle || 'Auto-match'}.`,
      `Section title: "${String(sectionTitle || '')}" (kind: ${String(sectionKind || 'general')}).`,
      ``,
      `LOCKED ENTITIES (MUST stay 100% VERBATIM — never rename, translate, or omit):`,
      JSON.stringify(relevantLockedEntities),
      ``,
      `BANNED OLD-TOPIC TERMS (MUST be completely purged — zero occurrences allowed):`,
      JSON.stringify(relevantBannedTerms),
      ``,
      `APPROVED EVIDENCE SHEET (use ONLY these verified statistics & citations consistently across all chapters; mark missing local statistics as "[Verify local figure]"):`,
      evidenceText,
      ``,
      isPrimaryResults
        ? userDataNote
          ? `PRIMARY DATA SECTION: Use ONLY this investigator-provided real data:\n${userDataNote}\nNever invent extra statistics or quotes.`
          : `PRIMARY DATA SECTION: DO NOT fabricate fake participant counts, percentages, p-values, or interview quotes. Adapt labels/structure to the new topic and insert "[Insert your collected data]" wherever real collected study data belongs.`
        : '',
      `UPLOADED REFERENCE EXCERPTS (paraphrase originally — do NOT copy phrasing verbatim):`,
      refText,
      ``,
      `TEXT UNITS TO UPDATE (if a unit has scriptHint such as "Tamil" or "Malayalam", write naturally in THAT SAME language; preserve targetWordMin–targetWordMax whenever present):`,
      JSON.stringify(unitsWithBounds),
      ``,
      `Return valid JSON: { "replacements": [ { "id": "<unitId>", "text": "<updated text>" } ] } covering EVERY input unit ID exactly once.`,
    ]
      .filter(Boolean)
      .join('\n');

    // Live google_search belongs in Step 2 (Evidence discovery), not routine paragraph rewriting,
    // where web tool roundtrips add 3-10s latency per batch and risk unapproved figures.
    const tools =
      enableSearchGrounding &&
      !isPrimaryResults &&
      approvedEvidence.length === 0 &&
      refText === 'None supplied.' &&
      accuracyMode === 'high_precision'
        ? [{ type: 'google_search' as const }]
        : undefined;

    const systemInstruction = buildScholarlySystemInstruction(
      'You are a careful university academic editor adapting an existing template document to a new topic. Keep every locked entity verbatim, keep multilingual scripts in their original language, and stay consistent with the approved Evidence Sheet.',
      topic
    );

    const smartRes = await runSmartMultiProviderTask({
      systemInstruction,
      prompt,
      expectJson: true,
      routing: req.body?.routing,
      runGemini: async () => {
        const clients = getGeminiClients();
        const r = await runInteractionWithFailover(clients, {
          model,
          input: prompt,
          tools,
          generation_config: getThinkingConfig(model, accuracyMode),
          system_instruction: systemInstruction,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                replacements: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      text: { type: 'string' },
                    },
                    required: ['id', 'text'],
                  },
                },
              },
              required: ['replacements'],
            },
          },
          store: false,
        });
        return { ...r, webSources: extractUrlCitations(r.interaction) };
      },
    });

    const { outputText, modelUsed, providerUsed, searchFallbackUsed, fallbackNotice, webSources, attemptedProviders } = smartRes;
    const parsed = parseJsonSafe<{ replacements: Array<{ id: string; text: string }> }>(
      outputText
    );

    const replacements: Record<string, string> = {};
    for (const item of parsed.replacements || []) {
      if (item && typeof item.id === 'string' && typeof item.text === 'string') {
        replacements[item.id] = item.text;
      }
    }

    // Deterministic precision check; triggers ONE conditional extra Gemini API call
    // ONLY for units that dropped a locked entity, leaked a banned term, lost script, or fabricated figures/citations.
    let autoRepairedCount = 0;
    const repairCheck = findBatchUnitRepairTargets({
      units,
      replacements,
      lockedEntities,
      bannedTerms,
      evidenceCards: approvedEvidence,
      referenceExcerpts,
      userDataNote,
      sectionKind,
      rewriteMode,
    });

    if (repairCheck.targets.length > 0) {
      try {
        const repairPrompt = [
          `FIX ONLY these ${repairCheck.targets.length} unit(s) for NEW topic: "${String(topic?.title || '')}".`,
          `Preserve original meaning & target word count (±10%), keep every locked name verbatim, purge all banned old-topic terms, and use ONLY approved evidence figures/citations (or "[Verify local figure]").`,
          `APPROVED EVIDENCE SHEET:\n${evidenceText}`,
          `UNITS WITH ISSUES:\n${JSON.stringify(repairCheck.targets)}`,
          `Return valid JSON: { "replacements": [ { "id": "<unitId>", "text": "<corrected text>" } ] }.`,
        ].join('\n\n');

        const activeModel = modelUsed || model;
        const repairRes = await runSmartMultiProviderTask({
          systemInstruction,
          prompt: repairPrompt,
          expectJson: true,
          timeoutMs: 18_000,
          routing: req.body?.routing,
          runGemini: async () => {
            const clients = getGeminiClients();
            return runInteractionWithFailover(
              clients,
              {
                model: activeModel,
                input: repairPrompt,
                generation_config: getThinkingConfig(activeModel, 'balanced'),
                system_instruction: systemInstruction,
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: {
                    type: 'object',
                    properties: {
                      replacements: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            id: { type: 'string' },
                            text: { type: 'string' },
                          },
                          required: ['id', 'text'],
                        },
                      },
                    },
                    required: ['replacements'],
                  },
                },
                store: false,
              },
              { timeoutMs: 18_000 }
            );
          },
        });

        const repairedParsed = parseJsonSafe<{ replacements: Array<{ id: string; text: string }> }>(
          repairRes.outputText
        );
        const unitById = new Map(units.map((u) => [u.id, u]));
        const refFiles = (referenceExcerpts || []).map((r, i) => ({
          id: `ref-${i}`,
          name: r.fileName,
          format: 'txt' as const,
          sizeBytes: r.text.length,
          wordCount: 0,
          pageCount: 1,
          text: r.text,
          isPrimaryCitationSource: r.isPrimary,
          extractedAt: '',
        }));
        const lockedObjs = lockedEntities.map((value, i) => ({
          id: `le-${i}`,
          value,
          category: 'institution' as const,
          locked: true,
        }));
        const cardObjs = approvedEvidence.map((c: any, i: number) => ({
          id: String(c.id || `ev-${i}`),
          keyFact: String(c.keyFact || ''),
          sampleOrStat: c.sampleOrStat ? String(c.sampleOrStat) : undefined,
          authorYear: String(c.authorYear || ''),
          journalOrSource: String(c.journalOrSource || ''),
          citationText: String(c.citationText || ''),
          sourceType: 'web_search' as const,
          included: c.included !== false,
          verified: Boolean(c.verified),
        }));

        for (const item of repairedParsed.replacements || []) {
          if (!item || typeof item.id !== 'string' || typeof item.text !== 'string') continue;
          const origUnit = unitById.get(item.id);
          if (!origUnit) continue;
          const prevScore = repairCheck.scoreByUnitId[item.id] ?? 0;
          const nextEval = evaluateUnitCandidate(origUnit, item.text, {
            lockedEntities: lockedObjs,
            bannedTerms,
            evidenceCards: cardObjs,
            references: refFiles,
            userDataNote,
            sectionKind,
            rewriteMode,
          });
          if (nextEval.violationCount < prevScore) {
            replacements[item.id] = item.text;
            autoRepairedCount += 1;
          }
        }
      } catch {
        // Optional precision micro-repair failed gracefully; keep primary replacements
      }
    }

    res.json({
      replacements,
      webSources,
      searchFallbackUsed,
      modelUsed,
      providerUsed,
      fallbackNotice,
      attemptedProviders,
      autoRepairedCount,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// 5. Targeted Leakage Cleaner
app.post('/api/gemini/fix-leakage', async (req: Request, res: Response) => {
  try {
    const model = getSafeModel(req.body?.model);
    const validated = validateFixLeakagePayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, code: 'bad_request' });
      return;
    }
    const { accuracyMode, topic } = req.body ?? {};
    const { lockedEntities, bannedTerms, items } = validated.value;

    if (items.length === 0) {
      res.json({ replacements: {} });
      return;
    }

    const prompt = [
      `Clean remaining old-topic terms for the NEW topic: "${String(topic?.title || '')}".`,
      `Locked entities (keep verbatim): ${JSON.stringify(lockedEntities || [])}`,
      `Banned old-topic terms (remove EVERY occurrence): ${JSON.stringify(bannedTerms || [])}`,
      `Items to fix (keep approximate wordCount & original language scriptHint):`,
      JSON.stringify(items),
      `Return valid JSON: { "replacements": [ { "id": "<unitId>", "text": "<cleaned text>" } ] }.`,
    ].join('\n\n');

    const systemInstruction = buildScholarlySystemInstruction(
      'Remove all banned old-topic terminology completely while keeping locked names intact and preserving multilingual scripts.',
      topic
    );

    const smartRes = await runSmartMultiProviderTask({
      systemInstruction,
      prompt,
      expectJson: true,
      routing: req.body?.routing,
      runGemini: async () => {
        const clients = getGeminiClients();
        return runInteractionWithFailover(clients, {
          model,
          input: prompt,
          generation_config: getThinkingConfig(model, accuracyMode),
          system_instruction: systemInstruction,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                replacements: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      text: { type: 'string' },
                    },
                    required: ['id', 'text'],
                  },
                },
              },
              required: ['replacements'],
            },
          },
          store: false,
        });
      },
    });

    const parsed = parseJsonSafe<{ replacements: Array<{ id: string; text: string }> }>(
      smartRes.outputText
    );

    const replacements: Record<string, string> = {};
    for (const item of parsed.replacements || []) {
      if (item && typeof item.id === 'string' && typeof item.text === 'string') {
        replacements[item.id] = item.text;
      }
    }
    res.json({
      replacements,
      modelUsed: smartRes.modelUsed,
      providerUsed: smartRes.providerUsed,
      fallbackNotice: smartRes.fallbackNotice,
      attemptedProviders: smartRes.attemptedProviders,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// 5b. One-click Academic Paraphrase for Flagged Units
app.post('/api/gemini/paraphrase-unit', async (req: Request, res: Response) => {
  try {
    const model = getSafeModel(req.body?.model);
    const validated = validateParaphrasePayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, code: 'bad_request' });
      return;
    }
    const { accuracyMode, topic } = req.body ?? {};
    const {
      lockedEntities,
      currentText,
      matchedPhrases: safePhrases,
      wordCount,
      scriptHint,
    } = validated.value;

    const prompt = [
      `Paraphrase the following academic passage originally so it expresses the same scholarly meaning without reusing phrasing from the overlapping source spans.`,
      `Keep approximate word count (~${wordCount} words).`,
      scriptHint ? `Keep the output strictly in ${scriptHint}.` : '',
      `Keep ALL in-text citations, numbers, and statistics accurate and keep these locked entities 100% verbatim: ${JSON.stringify(lockedEntities)}.`,
      safePhrases.length > 0
        ? `Overlapping phrases to reword completely (while preserving meaning and attribution): ${JSON.stringify(safePhrases)}`
        : '',
      `PASSAGE:\n${currentText}`,
      `Return valid JSON: { "text": "<paraphrased passage>" }.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const systemInstruction = buildScholarlySystemInstruction(
      'You are an academic paraphrasing editor helping a student express cited ideas in their own original scholarly wording while keeping citations, verified facts, locked names, and multilingual scripts exact.',
      topic
    );

    const smartRes = await runSmartMultiProviderTask({
      systemInstruction,
      prompt,
      expectJson: true,
      routing: req.body?.routing,
      runGemini: async () => {
        const clients = getGeminiClients();
        return runInteractionWithFailover(clients, {
          model,
          input: prompt,
          generation_config: getThinkingConfig(model, accuracyMode),
          system_instruction: systemInstruction,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                text: { type: 'string' },
              },
              required: ['text'],
            },
          },
          store: false,
        });
      },
    });

    const parsed = parseJsonSafe<{ text: string }>(smartRes.outputText);
    const text = typeof parsed.text === 'string' && parsed.text.trim().length > 0 ? parsed.text.trim() : currentText;
    res.json({
      text,
      modelUsed: smartRes.modelUsed,
      providerUsed: smartRes.providerUsed,
      fallbackNotice: smartRes.fallbackNotice,
      attemptedProviders: smartRes.attemptedProviders,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

// AI is strictly for text analysis, evidence structuring, and academic writing/rewriting.
// All emblems, logos, fixed pages, and visual snips come directly from the uploaded original file.

// ─── Live Academic Citation Verification (PubMed E-utilities + Crossref) ───
const DOI_RE = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/;
const STRICT_DOI_RE = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
const STRICT_PMID_RE = /^\d{1,10}$/;
const CITATION_USER_AGENT = 'TemplateShiftAI/1.0 (https://templateshift.local; academic-citation-verifier)';

function extractDoiFromText(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = decodeURIComponent(raw).replace(/[.,;)\]]+$/, '');
  const m = cleaned.match(DOI_RE);
  if (!m) return null;
  const doi = m[1].replace(/[.,;)\]]+$/, '');
  return STRICT_DOI_RE.test(doi) ? doi : null;
}

function extractPmidFromText(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (STRICT_PMID_RE.test(trimmed)) return trimmed;
  const m = trimmed.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{1,10})/i) || trimmed.match(/pmid[:\s]*(\d{1,10})/i);
  return m && STRICT_PMID_RE.test(m[1]) ? m[1] : null;
}

function extractYearFromText(raw?: string): string | null {
  const m = (raw || '').match(/\b(19\d{2}|20\d{2})\b/);
  return m ? m[1] : null;
}

function extractFirstAuthorSurname(raw?: string): string | null {
  const cleaned = (raw || '').replace(/et\s+al\.?/i, '').trim();
  if (!cleaned) return null;
  const m = cleaned.match(/^([A-Za-z][A-Za-z'-]{1,})/);
  return m ? m[1].toLowerCase() : null;
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);
}

function formatVerifiedCitation(meta: {
  authors: string[];
  year: string;
  title: string;
  journal: string;
  doi?: string;
  pmid?: string;
  style?: string;
}): string {
  const style = (meta.style || 'APA').toLowerCase();
  const safeAuthors = meta.authors.filter(Boolean);
  const authorListShort =
    safeAuthors.length === 0
      ? 'Unknown Author'
      : safeAuthors.length === 1
      ? safeAuthors[0]
      : safeAuthors.length <= 3
      ? safeAuthors.join(', ')
      : `${safeAuthors.slice(0, 3).join(', ')}, et al.`;

  const idSuffix = meta.doi
    ? `https://doi.org/${meta.doi}`
    : meta.pmid
    ? `https://pubmed.ncbi.nlm.nih.gov/${meta.pmid}/`
    : '';

  const cleanTitle = meta.title.replace(/\.+$/, '');
  const cleanJournal = meta.journal || 'Peer-reviewed journal';

  if (style === 'vancouver') {
    const vAuthors =
      safeAuthors.length > 6
        ? `${safeAuthors.slice(0, 6).join(', ')}, et al.`
        : safeAuthors.join(', ') || 'Unknown Author';
    return `${vAuthors}. ${cleanTitle}. ${cleanJournal}. ${meta.year}.${meta.doi ? ` doi:${meta.doi}` : meta.pmid ? ` PMID:${meta.pmid}` : ''}`;
  }
  if (style === 'ieee') {
    return `${authorListShort}, "${cleanTitle}," ${cleanJournal}, ${meta.year}.${meta.doi ? ` doi: ${meta.doi}.` : ''}`;
  }
  if (style === 'harvard') {
    return `${authorListShort} (${meta.year}) '${cleanTitle}', ${cleanJournal}.${idSuffix ? ` Available at: ${idSuffix}` : ''}`;
  }
  // APA / Auto-match default
  return `${authorListShort} (${meta.year}). ${cleanTitle}. ${cleanJournal}.${idSuffix ? ` ${idSuffix}` : ''}`;
}

interface ResolvedPaper {
  source: 'pubmed' | 'crossref';
  title: string;
  authors: string[];
  year: string;
  journal: string;
  doi?: string;
  pmid?: string;
  url: string;
  authorYear: string;
}

async function fetchJsonWithTimeout(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': CITATION_USER_AGENT,
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Upstream citation API returned ${res.status}`);
  }
  return res.json();
}

function parseCrossrefWork(work: any): ResolvedPaper | null {
  if (!work || typeof work !== 'object') return null;
  const title = Array.isArray(work.title) ? String(work.title[0] || '').trim() : String(work.title || '').trim();
  if (!title) return null;
  const authors: string[] = Array.isArray(work.author)
    ? work.author
        .slice(0, 10)
        .map((a: any) => [a?.family, a?.given ? String(a.given)[0] : ''].filter(Boolean).join(' '))
        .filter(Boolean)
    : [];
  const year = String(
    work?.published?.['date-parts']?.[0]?.[0] ||
      work?.issued?.['date-parts']?.[0]?.[0] ||
      work?.created?.['date-parts']?.[0]?.[0] ||
      ''
  ).slice(0, 4);
  const journal = Array.isArray(work['container-title'])
    ? String(work['container-title'][0] || '').trim()
    : '';
  const doiRaw = typeof work.DOI === 'string' ? work.DOI.trim() : '';
  const doi = STRICT_DOI_RE.test(doiRaw) ? doiRaw : undefined;
  const url = doi ? `https://doi.org/${doi}` : typeof work.URL === 'string' && /^https?:\/\//i.test(work.URL) ? work.URL : '';
  const firstFamily = work?.author?.[0]?.family || authors[0] || 'Unknown';
  const authorYear = `${firstFamily}${authors.length > 1 ? ' et al.' : ''}${year ? `, ${year}` : ''}`;

  return {
    source: 'crossref',
    title,
    authors,
    year: year || 'n.d.',
    journal: journal || 'Crossref Record',
    doi,
    url,
    authorYear,
  };
}

function parsePubMedSummary(item: any, pmid: string): ResolvedPaper | null {
  if (!item || typeof item !== 'object' || item.error) return null;
  const title = String(item.title || '').replace(/<[^>]+>/g, '').replace(/\.+$/, '').trim();
  if (!title) return null;
  const authors: string[] = Array.isArray(item.authors)
    ? item.authors.slice(0, 10).map((a: any) => String(a?.name || '').trim()).filter(Boolean)
    : [];
  const year = extractYearFromText(String(item.pubdate || item.epubdate || '')) || 'n.d.';
  const journal = String(item.fulljournalname || item.source || 'PubMed Indexed Journal').trim();
  const doiObj = Array.isArray(item.articleids)
    ? item.articleids.find((x: any) => String(x?.idtype || '').toLowerCase() === 'doi')
    : null;
  const doiCandidate = doiObj?.value ? String(doiObj.value).trim() : '';
  const doi = STRICT_DOI_RE.test(doiCandidate) ? doiCandidate : undefined;
  const firstFamily = authors[0]?.split(/\s+/)[0] || 'Unknown';
  const authorYear = `${firstFamily}${authors.length > 1 ? ' et al.' : ''}${year !== 'n.d.' ? `, ${year}` : ''}`;

  return {
    source: 'pubmed',
    title,
    authors,
    year,
    journal,
    doi,
    pmid,
    url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    authorYear,
  };
}

async function lookupCrossrefByDoi(doi: string): Promise<ResolvedPaper | null> {
  if (!STRICT_DOI_RE.test(doi)) return null;
  try {
    const data = await fetchJsonWithTimeout(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    return parseCrossrefWork(data?.message);
  } catch {
    return null;
  }
}

async function lookupPubMedByPmid(pmid: string): Promise<ResolvedPaper | null> {
  if (!STRICT_PMID_RE.test(pmid)) return null;
  try {
    const data = await fetchJsonWithTimeout(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(pmid)}&retmode=json`
    );
    return parsePubMedSummary(data?.result?.[pmid], pmid);
  } catch {
    return null;
  }
}

async function searchPubMed(term: string, rows = 4): Promise<ResolvedPaper[]> {
  try {
    const searchData = await fetchJsonWithTimeout(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(term)}&retmax=${rows}&retmode=json&sort=relevance`
    );
    const ids: string[] = Array.isArray(searchData?.esearchresult?.idlist)
      ? searchData.esearchresult.idlist.filter((id: unknown): id is string => typeof id === 'string' && STRICT_PMID_RE.test(id))
      : [];
    if (ids.length === 0) return [];
    const summaryData = await fetchJsonWithTimeout(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(ids.join(','))}&retmode=json`
    );
    const out: ResolvedPaper[] = [];
    for (const id of ids) {
      const parsed = parsePubMedSummary(summaryData?.result?.[id], id);
      if (parsed) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

async function searchCrossref(term: string, rows = 4): Promise<ResolvedPaper[]> {
  try {
    const data = await fetchJsonWithTimeout(
      `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(term)}&rows=${rows}`
    );
    const items = Array.isArray(data?.message?.items) ? data.message.items : [];
    return items.map(parseCrossrefWork).filter((x: ResolvedPaper | null): x is ResolvedPaper => Boolean(x));
  } catch {
    return [];
  }
}

function scoreCandidateMatch(
  candidate: ResolvedPaper,
  input: { authorSurname: string | null; year: string | null; queryWords: string[]; journal: string }
): number {
  let score = 0;
  const authorsText = candidate.authors.join(' ').toLowerCase();
  const titleText = candidate.title.toLowerCase();
  const journalText = candidate.journal.toLowerCase();

  if (input.authorSurname) {
    if (authorsText.includes(input.authorSurname)) score += 4;
    else score -= 1;
  }
  if (input.year) {
    if (candidate.year === input.year) score += 3;
    else if (candidate.year !== 'n.d.' && Math.abs(Number(candidate.year) - Number(input.year)) <= 1) score += 1;
    else score -= 1;
  }
  if (input.journal) {
    const jWords = normalizeWords(input.journal).slice(0, 4);
    if (jWords.length > 0 && jWords.some((w) => journalText.includes(w))) score += 2;
  }
  let wordHits = 0;
  for (const w of input.queryWords.slice(0, 10)) {
    if (titleText.includes(w)) wordHits += 1;
  }
  score += Math.min(4, wordHits);
  return score;
}

// Live search against PubMed & Crossref to add real DOI/PMID-verified citations
app.post('/api/citations/lookup', async (req: Request, res: Response) => {
  try {
    const query = String(req.body?.query || '').trim();
    const citationStyle = String(req.body?.citationStyle || 'APA');
    const rawLimit = Number(req.body?.limit || 6);
    const limit = Math.max(1, Math.min(8, Number.isFinite(rawLimit) ? rawLimit : 6));

    if (query.length < 3 || query.length > 240) {
      res.status(400).json({ error: 'Enter a search query between 3 and 240 characters (keywords, title, DOI, or PMID).' });
      return;
    }

    const directDoi = extractDoiFromText(query);
    const directPmid = !directDoi ? extractPmidFromText(query) : null;

    let combined: ResolvedPaper[] = [];
    if (directDoi) {
      const hit = await lookupCrossrefByDoi(directDoi);
      if (hit) combined = [hit];
    } else if (directPmid) {
      const hit = await lookupPubMedByPmid(directPmid);
      if (hit) combined = [hit];
    } else {
      const perSource = Math.max(2, Math.ceil(limit / 2));
      const [pm, cr] = await Promise.all([
        searchPubMed(query, perSource),
        searchCrossref(query, perSource),
      ]);
      const seen = new Set<string>();
      for (const item of [...pm, ...cr]) {
        const key = (item.doi || item.pmid || item.title).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        combined.push(item);
      }
    }

    const results = combined.slice(0, limit).map((p) => ({
      ...p,
      citationText: formatVerifiedCitation({ ...p, style: citationStyle }),
      verifiedAt: new Date().toISOString(),
    }));

    res.json({ results });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach PubMed or Crossref right now.',
    });
  }
});

// Programmatically verify existing Evidence Cards against PubMed & Crossref DOI records
app.post('/api/citations/verify', async (req: Request, res: Response) => {
  try {
    const rawCards = Array.isArray(req.body?.cards) ? req.body.cards : [];
    const citationStyle = String(req.body?.citationStyle || 'APA');

    if (rawCards.length === 0) {
      res.json({ verifications: [] });
      return;
    }
    if (rawCards.length > 20) {
      res.status(400).json({ error: 'Verify up to 20 citations per batch.' });
      return;
    }

    const nowIso = new Date().toISOString();

    const verifications = await Promise.all(
      rawCards.map(async (card: any) => {
        const id = String(card?.id || '');
        const keyFact = String(card?.keyFact || '').slice(0, 220);
        const authorYear = String(card?.authorYear || '').slice(0, 120);
        const journalOrSource = String(card?.journalOrSource || '').slice(0, 160);
        const urlInput = String(card?.url || '').slice(0, 300);

        const doi = extractDoiFromText(card?.doi) || extractDoiFromText(urlInput) || extractDoiFromText(card?.citationText);
        const pmid = extractPmidFromText(card?.pmid) || extractPmidFromText(urlInput) || extractPmidFromText(card?.citationText);

        // 1. Exact DOI verification via Crossref
        if (doi) {
          const hit = await lookupCrossrefByDoi(doi);
          if (hit) {
            return {
              id,
              status: 'crossref_verified' as const,
              source: 'crossref' as const,
              doi: hit.doi || doi,
              pmid: hit.pmid,
              url: hit.url,
              title: hit.title,
              authorYear: hit.authorYear,
              journalOrSource: hit.journal,
              citationText: formatVerifiedCitation({ ...hit, style: citationStyle }),
              note: `DOI confirmed on Crossref (${hit.doi || doi}).`,
              verifiedAt: nowIso,
            };
          }
          return {
            id,
            status: 'mismatch' as const,
            doi,
            note: `DOI ${doi} was not found on Crossref. Double-check or remove this citation.`,
            verifiedAt: nowIso,
          };
        }

        // 2. Exact PMID verification via PubMed
        if (pmid) {
          const hit = await lookupPubMedByPmid(pmid);
          if (hit) {
            return {
              id,
              status: 'pubmed_verified' as const,
              source: 'pubmed' as const,
              doi: hit.doi,
              pmid: hit.pmid || pmid,
              url: hit.url,
              title: hit.title,
              authorYear: hit.authorYear,
              journalOrSource: hit.journal,
              citationText: formatVerifiedCitation({ ...hit, style: citationStyle }),
              note: `PMID ${pmid} confirmed on PubMed.`,
              verifiedAt: nowIso,
            };
          }
          return {
            id,
            status: 'mismatch' as const,
            pmid,
            note: `PMID ${pmid} was not found on PubMed. Double-check or remove this citation.`,
            verifiedAt: nowIso,
          };
        }

        // 3. Bibliographic search match across PubMed & Crossref
        const authorSurname = extractFirstAuthorSurname(authorYear);
        const year = extractYearFromText(authorYear);
        const searchTerm = [authorSurname, year, keyFact.split(/\s+/).slice(0, 8).join(' ')].filter(Boolean).join(' ').trim();

        if (searchTerm.length < 4) {
          return {
            id,
            status: 'unverified' as const,
            note: 'Add author, year, DOI, or PMID to verify automatically.',
            verifiedAt: nowIso,
          };
        }

        const [pmHits, crHits] = await Promise.all([
          searchPubMed(searchTerm, 3),
          searchCrossref([authorYear, journalOrSource, keyFact.slice(0, 90)].filter(Boolean).join(' '), 3),
        ]);
        const candidates = [...pmHits, ...crHits];
        const queryWords = normalizeWords(`${keyFact} ${journalOrSource}`);

        let best: ResolvedPaper | null = null;
        let bestScore = -1;
        for (const cand of candidates) {
          const sc = scoreCandidateMatch(cand, {
            authorSurname,
            year,
            queryWords,
            journal: journalOrSource,
          });
          if (sc > bestScore) {
            bestScore = sc;
            best = cand;
          }
        }

        if (best && bestScore >= 5) {
          return {
            id,
            status: best.source === 'pubmed' ? ('pubmed_verified' as const) : ('crossref_verified' as const),
            source: best.source,
            doi: best.doi,
            pmid: best.pmid,
            url: best.url,
            title: best.title,
            authorYear: best.authorYear,
            journalOrSource: best.journal,
            citationText: formatVerifiedCitation({ ...best, style: citationStyle }),
            note:
              best.source === 'pubmed'
                ? `Matched on PubMed (PMID ${best.pmid}).`
                : `Matched on Crossref${best.doi ? ` (DOI ${best.doi})` : ''}.`,
            verifiedAt: nowIso,
          };
        }

        return {
          id,
          status: 'unverified' as const,
          note: 'No strong match found in PubMed or Crossref. Verify manually before submission.',
          verifiedAt: nowIso,
        };
      })
    );

    res.json({ verifications });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Citation verification service error.',
    });
  }
});

// Return JSON 404 for unknown API routes instead of falling through to SPA HTML
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.', code: 'not_found' });
});

// Catch-all error handler so unexpected errors never leak stack traces in production
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Internal server error.';
  console.error('[server error]', req.method, req.path, message);
  if (req.path.startsWith('/api')) {
    res.status(500).json({ error: 'An unexpected server error occurred.', code: 'internal_error' });
    return;
  }
  res.status(500).send('Internal server error.');
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      app.use(
        express.static(distDir, {
          index: false,
          maxAge: '1y',
          immutable: true,
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.html') || filePath.endsWith('favicon.ico')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtml);
      });
    } else {
      app.get('*', (_req, res) => {
        res.status(503).send('Build output missing. Run "npm run build" before starting in production mode.');
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`TemplateShift AI server listening on http://localhost:${PORT} (${isProd ? 'production' : 'development'})`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    clearInterval(pruneTimer);
    server.close(() => {
      process.exit(0);
    });
    const forceTimer = setTimeout(() => process.exit(1), 10_000);
    forceTimer.unref?.();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
