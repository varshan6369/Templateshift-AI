import type {
  AccuracyMode,
  AiProviderId,
  AiRoutingPreferences,
  AvailableModelInfo,
  EvidenceCard,
  GroundingContext,
  PreservationManifest,
  ProviderHealthSnapshot,
  ReferenceFile,
  RewriteMode,
  TemplateDocument,
  TextUnit,
  TopicConfig,
} from '../types/workspace';

export interface ApiOptions {
  model: string;
  accuracyMode: AccuracyMode;
  enableSearchGrounding: boolean;
  routing?: AiRoutingPreferences;
}

let activeRoutingPreferences: AiRoutingPreferences | undefined;

export function setActiveRoutingPreferences(routing?: AiRoutingPreferences): void {
  activeRoutingPreferences = routing;
}

const DEFAULT_RETRY_DELAYS = [800, 1800];
const CLIENT_REQUEST_TIMEOUT_MS = 95_000;

export class ApiClientError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function postJsonWithRetry<T>(
  url: string,
  payload: unknown,
  signal?: AbortSignal
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= DEFAULT_RETRY_DELAYS.length; attempt++) {
    const attemptController = new AbortController();
    const timeoutId = setTimeout(() => attemptController.abort(new Error('Request timed out')), CLIENT_REQUEST_TIMEOUT_MS);
    const onCallerAbort = () => attemptController.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutId);
        throw new DOMException('Aborted', 'AbortError');
      }
      signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: attemptController.signal,
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        return data as T;
      }

      const errorMessage =
        typeof data?.error === 'string' && data.error.trim().length > 0
          ? data.error
          : `Request failed with status ${response.status}.`;

      const errorCode = typeof data?.code === 'string' ? data.code : undefined;

      // Do not retry non-transient billing/invalid-key/not-found/exhausted errors (server already handles model failover)
      if (
        errorCode === 'billing_required' ||
        errorCode === 'invalid_key' ||
        errorCode === 'model_unavailable' ||
        errorCode === 'rate_limited' ||
        errorCode === 'service_unavailable'
      ) {
        throw new ApiClientError(errorMessage, response.status, errorCode);
      }

      if ((response.status === 429 || response.status >= 500) && attempt < DEFAULT_RETRY_DELAYS.length) {
        await new Promise((r) => setTimeout(r, DEFAULT_RETRY_DELAYS[attempt]));
        continue;
      }

      throw new ApiClientError(errorMessage, response.status, errorCode);
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (err instanceof ApiClientError) {
        const retryableServerTimeout = err.code === 'upstream_timeout' || err.status === 504;
        if (!retryableServerTimeout && (err.code || err.status < 500)) throw err;
      }
      const isTimeoutAbort = err instanceof DOMException && err.name === 'AbortError' && !signal?.aborted;
      lastError = isTimeoutAbort
        ? new Error('Server request timed out after 95s')
        : err instanceof Error
        ? err
        : new Error(String(err));
      if (attempt < DEFAULT_RETRY_DELAYS.length && (isTimeoutAbort || /network|fetch|timeout/i.test(lastError.message))) {
        await new Promise((r) => setTimeout(r, DEFAULT_RETRY_DELAYS[attempt]));
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  throw lastError ?? new Error('Unknown API error.');
}

export async function fetchAiProviders(): Promise<{
  ok: boolean;
  providers: ProviderHealthSnapshot[];
}> {
  const response = await fetch('/api/ai/providers', { method: 'GET' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiClientError(
      typeof data?.error === 'string' ? data.error : `Failed to load AI providers (${response.status}).`,
      response.status
    );
  }
  return data as { ok: boolean; providers: ProviderHealthSnapshot[] };
}

export async function testAiProviders(
  providerId?: AiProviderId,
  model?: string
): Promise<{
  ok: boolean;
  results: Array<{
    id: AiProviderId;
    ok: boolean;
    latencyMs: number;
    model?: string;
    modelUsed?: string;
    message: string;
    error?: string;
  }>;
  providers: ProviderHealthSnapshot[];
}> {
  return postJsonWithRetry('/api/ai/test', { providerId, model });
}

export async function resetAiProviderHealth(): Promise<{
  ok: boolean;
  providers: ProviderHealthSnapshot[];
}> {
  return postJsonWithRetry('/api/ai/reset-health', {});
}

export async function testAndLoadModelsApi(model: string): Promise<{
  ok: boolean;
  model: string;
  modelFallbackUsed?: boolean;
  fallbackNotice?: string;
  message: string;
  models: AvailableModelInfo[];
}> {
  return postJsonWithRetry('/api/gemini/models', { model });
}

export async function testGeminiConnection(
  model: string
): Promise<{ ok: boolean; model: string; message: string }> {
  return postJsonWithRetry('/api/gemini/test', { model });
}

export async function generateManifestApi(
  template: TemplateDocument,
  topic: TopicConfig,
  opts: ApiOptions
): Promise<PreservationManifest> {
  const sampleUnits = template.units.slice(0, 140).map((u) => ({
    id: u.id,
    kind: u.kind,
    page: u.pageNumber,
    sectionId: u.sectionId,
    text: u.text.slice(0, 320),
  }));

  const sectionSummary = template.sections.map((s) => ({
    id: s.id,
    title: s.title,
    kind: s.kind,
    pageStart: s.pageStart,
    pageEnd: s.pageEnd,
    sensitive: s.sensitive,
  }));

  const data = await postJsonWithRetry<{
    manifest: Omit<PreservationManifest, 'keepExactNamesLocked' | 'generatedAt' | 'sourceModel'>;
    modelUsed?: string;
    providerUsed?: AiProviderId;
    fallbackNotice?: string;
    attemptedProviders?: string[];
  }>('/api/gemini/manifest', {
    model: opts.model,
    accuracyMode: opts.accuracyMode,
    routing: opts.routing ?? activeRoutingPreferences,
    fileName: template.fileName,
    newTopicTitle: topic.title,
    quickDetectedNames: template.quickDetectedNames,
    headerPreview: template.headerPreview,
    footerPreview: template.footerPreview,
    sections: sectionSummary,
    sampleUnits,
  });

  return {
    ...data.manifest,
    keepExactNamesLocked: true,
    generatedAt: new Date().toISOString(),
    sourceModel: data.modelUsed || opts.model,
  };
}

export async function buildGroundingSummaryApi(
  topic: TopicConfig,
  references: ReferenceFile[],
  opts: ApiOptions,
  options?: { searchMore?: boolean; excludeTitles?: string[] }
): Promise<{
  grounding: GroundingContext;
  searchFallbackUsed?: boolean;
  modelUsed?: string;
  providerUsed?: AiProviderId;
  fallbackNotice?: string;
  attemptedProviders?: string[];
  note?: string;
}> {
  const excerpts = references.map((r) => ({
    name: r.name,
    isPrimary: r.isPrimaryCitationSource,
    text: r.text.slice(0, 5000),
  }));

  const data = await postJsonWithRetry<{
    grounding: Omit<GroundingContext, 'builtAt'>;
    searchFallbackUsed?: boolean;
    modelUsed?: string;
    providerUsed?: AiProviderId;
    fallbackNotice?: string;
    attemptedProviders?: string[];
    note?: string;
  }>('/api/gemini/grounding-summary', {
    model: opts.model,
    accuracyMode: opts.accuracyMode,
    enableSearchGrounding: opts.enableSearchGrounding,
    routing: opts.routing ?? activeRoutingPreferences,
    topic,
    references: excerpts,
    searchMore: Boolean(options?.searchMore),
    excludeTitles: options?.excludeTitles || [],
  });

  return {
    grounding: {
      ...data.grounding,
      builtAt: new Date().toISOString(),
    },
    searchFallbackUsed: data.searchFallbackUsed,
    modelUsed: data.modelUsed,
    providerUsed: data.providerUsed,
    fallbackNotice: data.fallbackNotice,
    attemptedProviders: data.attemptedProviders,
    note: data.note,
  };
}

export async function rewriteSectionUnitsApi(
  payload: {
    model: string;
    accuracyMode: AccuracyMode;
    enableSearchGrounding: boolean;
    routing?: AiRoutingPreferences;
    rewriteMode?: RewriteMode;
    sectionTitle: string;
    sectionKind: string;
    topic: TopicConfig;
    lockedEntities: string[];
    bannedTerms: string[];
    evidenceCards: EvidenceCard[];
    referenceExcerpts: Array<{ fileName: string; isPrimary: boolean; text: string }>;
    userDataNote?: string;
    units: Array<Pick<TextUnit, 'id' | 'kind' | 'wordCount' | 'scriptHint' | 'text'>>;
  },
  signal?: AbortSignal
): Promise<{
  replacements: Record<string, string>;
  webSources?: Array<{ title: string; url: string }>;
  searchFallbackUsed?: boolean;
  modelUsed?: string;
  providerUsed?: AiProviderId;
  fallbackNotice?: string;
  attemptedProviders?: string[];
}> {
  return postJsonWithRetry(
    '/api/gemini/rewrite-section',
    {
      ...payload,
      routing: payload.routing ?? activeRoutingPreferences,
    },
    signal
  );
}

export async function fixLeakageUnitsApi(payload: {
  model: string;
  accuracyMode: AccuracyMode;
  enableSearchGrounding: boolean;
  routing?: AiRoutingPreferences;
  topic: TopicConfig;
  lockedEntities: string[];
  bannedTerms: string[];
  items: Array<{
    unitId: string;
    leakedTerms: string[];
    currentText: string;
    wordCount: number;
    scriptHint?: string;
  }>;
}): Promise<{
  replacements: Record<string, string>;
  modelUsed?: string;
  providerUsed?: AiProviderId;
  fallbackNotice?: string;
}> {
  return postJsonWithRetry('/api/gemini/fix-leakage', {
    ...payload,
    routing: payload.routing ?? activeRoutingPreferences,
  });
}

export async function paraphraseUnitApi(payload: {
  model: string;
  accuracyMode: AccuracyMode;
  routing?: AiRoutingPreferences;
  topic: TopicConfig;
  lockedEntities: string[];
  currentText: string;
  matchedPhrases: string[];
  wordCount: number;
  scriptHint?: string;
}): Promise<{
  text: string;
  modelUsed?: string;
  providerUsed?: AiProviderId;
  fallbackNotice?: string;
}> {
  return postJsonWithRetry('/api/gemini/paraphrase-unit', {
    ...payload,
    routing: payload.routing ?? activeRoutingPreferences,
  });
}

export interface CitationLookupResult {
  source: 'pubmed' | 'crossref';
  title: string;
  authors: string[];
  year: string;
  journal: string;
  doi?: string;
  pmid?: string;
  url: string;
  authorYear: string;
  citationText: string;
  verifiedAt: string;
}

export interface CitationVerificationResult {
  id: string;
  status: 'pubmed_verified' | 'crossref_verified' | 'unverified' | 'mismatch';
  source?: 'pubmed' | 'crossref';
  doi?: string;
  pmid?: string;
  url?: string;
  title?: string;
  authorYear?: string;
  journalOrSource?: string;
  citationText?: string;
  note?: string;
  verifiedAt: string;
}

export async function lookupCitationsApi(
  query: string,
  citationStyle: string,
  limit = 6
): Promise<{ results: CitationLookupResult[] }> {
  return postJsonWithRetry('/api/citations/lookup', { query, citationStyle, limit });
}

export async function verifyEvidenceCardsApi(
  cards: EvidenceCard[],
  citationStyle: string
): Promise<{ verifications: CitationVerificationResult[] }> {
  return postJsonWithRetry('/api/citations/verify', {
    citationStyle,
    cards: cards.map((c) => ({
      id: c.id,
      keyFact: c.keyFact,
      authorYear: c.authorYear,
      journalOrSource: c.journalOrSource,
      citationText: c.citationText,
      doi: c.doi,
      pmid: c.pmid,
      url: c.url,
    })),
  });
}
