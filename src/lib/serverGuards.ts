export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxTrackedKeys?: number;
}

export interface SlidingWindowRateLimiter {
  check: (key: string, now?: number) => RateLimitResult;
  prune: (now?: number) => void;
  reset: () => void;
}

export function createRateLimiter(options: RateLimiterOptions): SlidingWindowRateLimiter {
  const windowMs = Math.max(1000, Math.floor(options.windowMs));
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const maxTrackedKeys = Math.max(50, Math.floor(options.maxTrackedKeys ?? 5000));
  const buckets = new Map<string, number[]>();

  const prune = (now = Date.now()) => {
    const cutoff = now - windowMs;
    for (const [k, hits] of buckets.entries()) {
      const kept = hits.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, kept);
      }
    }
  };

  const check = (rawKey: string, now = Date.now()): RateLimitResult => {
    const key = (rawKey || 'unknown').trim().slice(0, 128) || 'unknown';
    const cutoff = now - windowMs;

    if (buckets.size >= maxTrackedKeys && !buckets.has(key)) {
      prune(now);
      if (buckets.size >= maxTrackedKeys) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
    }

    const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= maxRequests) {
      const oldestInWindow = recent[0];
      const retryAfterMs = Math.max(1000, oldestInWindow + windowMs - now);
      buckets.set(key, recent);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(now);
    buckets.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      retryAfterSec: 0,
    };
  };

  const reset = () => {
    buckets.clear();
  };

  return { check, prune, reset };
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, maxLen);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function validateMaxArray(
  value: unknown,
  maxItems: number,
  label: string
): ValidationResult<unknown[]> {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, error: `${label} must be an array.` };
  }
  if (value.length > maxItems) {
    return { ok: false, error: `${label} exceeds the maximum allowed count (${maxItems}).` };
  }
  return { ok: true, value };
}

export function validateStringArray(
  value: unknown,
  maxItems: number,
  maxItemLen: number,
  label: string
): ValidationResult<string[]> {
  const arrCheck = validateMaxArray(value, maxItems, label);
  if (!arrCheck.ok) return arrCheck;
  const out: string[] = [];
  for (const item of arrCheck.value) {
    if (typeof item !== 'string') {
      return { ok: false, error: `Every entry in ${label} must be a string.` };
    }
    const trimmed = item.trim();
    if (trimmed.length > maxItemLen) {
      return { ok: false, error: `An entry in ${label} exceeds ${maxItemLen} characters.` };
    }
    if (trimmed.length > 0) {
      out.push(trimmed);
    }
  }
  return { ok: true, value: out };
}

export interface ValidatedManifestPayload {
  fileName: string;
  newTopicTitle: string;
  quickDetectedNames: string[];
  headerPreview: string[];
  footerPreview: string[];
  sections: Array<Record<string, unknown>>;
  sampleUnits: Array<{ id: string; kind: string; page: number; sectionId: string; text: string }>;
}

export function validateManifestPayload(
  body: unknown
): ValidationResult<ValidatedManifestPayload> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const unitsCheck = validateMaxArray(body.sampleUnits, 200, 'sampleUnits');
  if (!unitsCheck.ok) return unitsCheck;
  if (unitsCheck.value.length === 0) {
    return { ok: false, error: 'Template content is required to build the preservation manifest.' };
  }

  const sectionsCheck = validateMaxArray(body.sections, 200, 'sections');
  if (!sectionsCheck.ok) return sectionsCheck;
  const quickCheck = validateStringArray(body.quickDetectedNames, 150, 240, 'quickDetectedNames');
  if (!quickCheck.ok) return quickCheck;
  const headerCheck = validateStringArray(body.headerPreview, 30, 500, 'headerPreview');
  if (!headerCheck.ok) return headerCheck;
  const footerCheck = validateStringArray(body.footerPreview, 30, 500, 'footerPreview');
  if (!footerCheck.ok) return footerCheck;

  const sampleUnits: ValidatedManifestPayload['sampleUnits'] = [];
  for (const raw of unitsCheck.value) {
    if (!isPlainObject(raw)) continue;
    const text = clampString(raw.text, 2000).trim();
    if (!text) continue;
    sampleUnits.push({
      id: clampString(raw.id, 120),
      kind: clampString(raw.kind, 40) || 'paragraph',
      page: Number.isFinite(Number(raw.page)) ? Math.max(1, Math.min(5000, Number(raw.page))) : 1,
      sectionId: clampString(raw.sectionId, 120),
      text,
    });
  }
  if (sampleUnits.length === 0) {
    return { ok: false, error: 'Template content is required to build the preservation manifest.' };
  }

  const sections = sectionsCheck.value
    .filter(isPlainObject)
    .map((s) => ({
      id: clampString(s.id, 120),
      title: clampString(s.title, 300),
      kind: clampString(s.kind, 60),
      pageStart: Number.isFinite(Number(s.pageStart)) ? Number(s.pageStart) : 1,
      pageEnd: Number.isFinite(Number(s.pageEnd)) ? Number(s.pageEnd) : 1,
      sensitive: Boolean(s.sensitive),
    }));

  return {
    ok: true,
    value: {
      fileName: clampString(body.fileName, 260) || 'template',
      newTopicTitle: clampString(body.newTopicTitle, 500),
      quickDetectedNames: quickCheck.value,
      headerPreview: headerCheck.value,
      footerPreview: footerCheck.value,
      sections,
      sampleUnits,
    },
  };
}

export interface ValidatedGroundingPayload {
  references: Array<{ name: string; isPrimary: boolean; text: string }>;
  excludeTitles: string[];
}

export function validateGroundingPayload(
  body: unknown
): ValidationResult<ValidatedGroundingPayload> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const refsCheck = validateMaxArray(body.references, 20, 'references');
  if (!refsCheck.ok) return refsCheck;
  const excludeCheck = validateStringArray(body.excludeTitles, 120, 300, 'excludeTitles');
  if (!excludeCheck.ok) return excludeCheck;

  const references: ValidatedGroundingPayload['references'] = [];
  for (const raw of refsCheck.value) {
    if (!isPlainObject(raw)) {
      return { ok: false, error: 'Every reference entry must be an object.' };
    }
    const text = clampString(raw.text, 12000).trim();
    if (!text) continue;
    references.push({
      name: clampString(raw.name, 260) || 'reference',
      isPrimary: Boolean(raw.isPrimary),
      text,
    });
  }

  return {
    ok: true,
    value: {
      references,
      excludeTitles: excludeCheck.value,
    },
  };
}

export interface ValidatedRewritePayload {
  units: Array<{ id: string; kind: string; wordCount: number; scriptHint?: string; text: string }>;
  lockedEntities: string[];
  bannedTerms: string[];
  evidenceCards: Array<Record<string, unknown>>;
  referenceExcerpts: Array<{ fileName: string; isPrimary: boolean; text: string }>;
  userDataNote: string;
}

export function validateRewritePayload(
  body: unknown
): ValidationResult<ValidatedRewritePayload> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const unitsCheck = validateMaxArray(body.units, 40, 'units');
  if (!unitsCheck.ok) return unitsCheck;
  if (unitsCheck.value.length === 0) {
    return { ok: false, error: 'No text units supplied for section rewriting.' };
  }

  const lockedCheck = validateStringArray(body.lockedEntities, 250, 300, 'lockedEntities');
  if (!lockedCheck.ok) return lockedCheck;
  const bannedCheck = validateStringArray(body.bannedTerms, 250, 200, 'bannedTerms');
  if (!bannedCheck.ok) return bannedCheck;
  const evidenceCheck = validateMaxArray(body.evidenceCards, 60, 'evidenceCards');
  if (!evidenceCheck.ok) return evidenceCheck;
  const refCheck = validateMaxArray(body.referenceExcerpts, 12, 'referenceExcerpts');
  if (!refCheck.ok) return refCheck;

  const units: ValidatedRewritePayload['units'] = [];
  for (const raw of unitsCheck.value) {
    if (!isPlainObject(raw)) {
      return { ok: false, error: 'Each text unit must be an object.' };
    }
    const id = clampString(raw.id, 120).trim();
    const text = clampString(raw.text, 12000);
    if (!id) {
      return { ok: false, error: 'Each text unit must include an id.' };
    }
    units.push({
      id,
      kind: clampString(raw.kind, 40) || 'paragraph',
      wordCount: Number.isFinite(Number(raw.wordCount)) ? Math.max(0, Math.min(5000, Number(raw.wordCount))) : 0,
      scriptHint: typeof raw.scriptHint === 'string' && raw.scriptHint.trim() ? clampString(raw.scriptHint.trim(), 40) : undefined,
      text,
    });
  }

  const referenceExcerpts = refCheck.value
    .filter(isPlainObject)
    .map((r) => ({
      fileName: clampString(r.fileName, 260) || 'reference',
      isPrimary: Boolean(r.isPrimary),
      text: clampString(r.text, 12000),
    }))
    .filter((r) => r.text.trim().length > 0);

  const evidenceCards = evidenceCheck.value.filter(isPlainObject);

  return {
    ok: true,
    value: {
      units,
      lockedEntities: lockedCheck.value,
      bannedTerms: bannedCheck.value,
      evidenceCards,
      referenceExcerpts,
      userDataNote: clampString(body.userDataNote, 8000),
    },
  };
}

export interface ValidatedFixLeakagePayload {
  items: Array<{
    unitId: string;
    leakedTerms: string[];
    currentText: string;
    wordCount: number;
    scriptHint?: string;
  }>;
  lockedEntities: string[];
  bannedTerms: string[];
}

export function validateFixLeakagePayload(
  body: unknown
): ValidationResult<ValidatedFixLeakagePayload> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const itemsCheck = validateMaxArray(body.items, 60, 'items');
  if (!itemsCheck.ok) return itemsCheck;
  const lockedCheck = validateStringArray(body.lockedEntities, 250, 300, 'lockedEntities');
  if (!lockedCheck.ok) return lockedCheck;
  const bannedCheck = validateStringArray(body.bannedTerms, 250, 200, 'bannedTerms');
  if (!bannedCheck.ok) return bannedCheck;

  const items: ValidatedFixLeakagePayload['items'] = [];
  for (const raw of itemsCheck.value) {
    if (!isPlainObject(raw)) {
      return { ok: false, error: 'Each leakage item must be an object.' };
    }
    const unitId = clampString(raw.unitId, 120).trim();
    if (!unitId) continue;
    const termsCheck = validateStringArray(raw.leakedTerms, 40, 200, 'leakedTerms');
    if (!termsCheck.ok) return termsCheck;
    items.push({
      unitId,
      leakedTerms: termsCheck.value,
      currentText: clampString(raw.currentText, 10000),
      wordCount: Number.isFinite(Number(raw.wordCount)) ? Math.max(0, Math.min(5000, Number(raw.wordCount))) : 0,
      scriptHint: typeof raw.scriptHint === 'string' && raw.scriptHint.trim() ? clampString(raw.scriptHint.trim(), 40) : undefined,
    });
  }

  return {
    ok: true,
    value: {
      items,
      lockedEntities: lockedCheck.value,
      bannedTerms: bannedCheck.value,
    },
  };
}

export interface ValidatedParaphrasePayload {
  currentText: string;
  matchedPhrases: string[];
  lockedEntities: string[];
  wordCount: number;
  scriptHint?: string;
}

export function validateParaphrasePayload(
  body: unknown
): ValidationResult<ValidatedParaphrasePayload> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  if (typeof body.currentText !== 'string' || body.currentText.trim().length < 5) {
    return { ok: false, error: 'No text supplied for paraphrasing.' };
  }
  if (body.currentText.length > 10000) {
    return { ok: false, error: 'Passage exceeds the 10,000 character paraphrasing limit.' };
  }
  const phrasesCheck = validateStringArray(body.matchedPhrases, 20, 400, 'matchedPhrases');
  if (!phrasesCheck.ok) return phrasesCheck;
  const lockedCheck = validateStringArray(body.lockedEntities, 250, 300, 'lockedEntities');
  if (!lockedCheck.ok) return lockedCheck;

  return {
    ok: true,
    value: {
      currentText: body.currentText.slice(0, 6000),
      matchedPhrases: phrasesCheck.value.slice(0, 8),
      lockedEntities: lockedCheck.value,
      wordCount: Number.isFinite(Number(body.wordCount))
        ? Math.max(1, Math.min(5000, Number(body.wordCount)))
        : body.currentText.trim().split(/\s+/).length,
      scriptHint: typeof body.scriptHint === 'string' && body.scriptHint.trim() ? clampString(body.scriptHint.trim(), 40) : undefined,
    },
  };
}
