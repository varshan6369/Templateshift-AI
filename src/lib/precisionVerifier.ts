import type {
  DocumentPrecisionSummary,
  EditPolicy,
  EvidenceCard,
  LockedEntity,
  PrecisionFlagKind,
  PreservationManifest,
  ReferenceFile,
  TemplateDocument,
  TextUnit,
  UnitPrecisionFlag,
  UnitPrecisionResult,
} from '../types/workspace';
import { isUnitEditable } from './editControls.ts';

const PLACEHOLDER_RE = /\[(Insert|Replace|Upload|Attach|Verify)\b[^\]]*\]/i;

const SCRIPT_RANGES: Record<string, RegExp> = {
  Tamil: /[\u0B80-\u0BFF]/,
  'Hindi/Devanagari': /[\u0900-\u097F]/,
  Devanagari: /[\u0900-\u097F]/,
  Telugu: /[\u0C00-\u0C7F]/,
  Malayalam: /[\u0D00-\u0D7F]/,
  Kannada: /[\u0C80-\u0CFF]/,
  Arabic: /[\u0600-\u06FF]/,
  Chinese: /[\u4E00-\u9FFF]/,
};

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/** Normalize a numeric token so formatting differences like commas or spaces match consistently */
export function normalizeNumericToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/\s+/g, '')
    .replace(/\.$/, '');
}

/**
 * Extracts meaningful numeric facts from academic text:
 * percentages, decimals, p-values, sample sizes (n=...), years, and multi-digit figures.
 * Ignores isolated single-digit numbers and bare list indices (e.g. "1.", "2)").
 */
export function extractNumericTokens(text: string): string[] {
  if (!text) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  const coveredRanges: Array<[number, number]> = [];

  const isCovered = (start: number, end: number) =>
    coveredRanges.some(([s, e]) => start >= s && end <= e);

  const pushUnique = (raw: string, start: number, end: number) => {
    const clean = raw.trim().replace(/[,.;:]+$/g, '').trim();
    if (!clean) return;
    const key = clean.toLowerCase().replace(/\s+/g, '');
    coveredRanges.push([start, start + clean.length]);
    if (seen.has(key)) return;
    seen.add(key);
    results.push(clean);
  };

  // 1. p-values: p < 0.05, p=0.001, p ≤ 0.01
  const pValRe = /\bp\s*[<>=≤≥]\s*0?\.\d+/gi;
  for (const m of text.matchAll(pValRe)) {
    const start = m.index ?? 0;
    pushUnique(m[0], start, start + m[0].length);
  }

  // 2. Sample sizes: n = 120, N=450
  const nValRe = /\bn\s*=\s*\d[\d,]*(?:\.\d+)?/gi;
  for (const m of text.matchAll(nValRe)) {
    const raw = m[0].replace(/[,.;:]+$/g, '');
    const start = m.index ?? 0;
    pushUnique(raw, start, start + raw.length);
  }

  // 3. Percentages: 12%, 45.6 %, 0.8%
  const pctRe = /\b\d[\d,]*(?:\.\d+)?\s*%/g;
  for (const m of text.matchAll(pctRe)) {
    const start = m.index ?? 0;
    if (isCovered(start, start + m[0].length)) continue;
    pushUnique(m[0], start, start + m[0].length);
  }

  // 4. Decimals not already covered inside p-values, sample sizes, or percentages
  const decRe = /\b\d+\.\d+\b/g;
  for (const m of text.matchAll(decRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    pushUnique(m[0], start, end);
  }

  // 5. Years & multi-digit integers (>= 10), skipping things attached directly to letters or already covered
  const intRe = /(?<![a-zA-Z0-9-])\d[\d,]*(?![a-zA-Z0-9.%])/g;
  for (const m of text.matchAll(intRe)) {
    const raw = m[0].replace(/[,.;:]+$/g, '');
    const start = m.index ?? 0;
    const end = start + raw.length;
    if (isCovered(start, end)) continue;
    const clean = raw.replace(/,/g, '');
    if (clean.length < 2) continue;
    // Skip bracketed citation numbers like [12]
    const prev = start > 0 ? text[start - 1] : '';
    const next = end < text.length ? text[end] : '';
    if (prev === '[' && next === ']') continue;
    pushUnique(raw, start, end);
  }

  return results;
}

/**
 * Extracts raw numeric core values (like "0.05", "120", "45.6", "2024") from any grounding text
 * so a grounded token like "120 participants" or "n = 120" satisfies "n=120" cleanly.
 */
function addCoreNumbersToSet(source: string, target: Set<string>): void {
  if (!source) return;
  for (const tok of extractNumericTokens(source)) {
    const norm = normalizeNumericToken(tok);
    target.add(norm);
    const bare = norm.replace(/^[pn][<>=≤≥]/, '').replace(/%$/, '');
    if (bare) target.add(bare);
  }
  for (const m of source.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const bare = m[0].replace(/,/g, '');
    if (bare.length >= 2 || bare.includes('.')) {
      target.add(bare);
    }
  }
}

export function buildGroundingNumericCorpus(
  evidenceCards: EvidenceCard[],
  references: ReferenceFile[],
  userDataNote?: string,
  originalText?: string
): Set<string> {
  const corpus = new Set<string>();
  addCoreNumbersToSet(originalText || '', corpus);
  addCoreNumbersToSet(userDataNote || '', corpus);
  for (const card of evidenceCards) {
    if (!card.included) continue;
    addCoreNumbersToSet(card.keyFact, corpus);
    addCoreNumbersToSet(card.sampleOrStat || '', corpus);
    addCoreNumbersToSet(card.authorYear, corpus);
    addCoreNumbersToSet(card.citationText, corpus);
  }
  for (const ref of references) {
    // Cap per-reference scan safely for very large PDFs
    addCoreNumbersToSet(ref.text.slice(0, 60_000), corpus);
  }
  return corpus;
}

/** Extract in-text citations: "(Author, 2021)", "(Author et al., 2020)", "[1]", "[1, 3]" */
export function extractInTextCitations(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();

  // Parenthetical author-year citations
  const authorYearRe = /\(([A-Z][A-Za-z'’-]+(?:\s+(?:et\s+al\.?|and\s+[A-Z][A-Za-z'’-]+|&\s+[A-Z][A-Za-z'’-]+))?,?\s*(?:19|20)\d{2}[a-z]?(?:;\s*[^)]{3,60})*)\)/g;
  for (const m of text.matchAll(authorYearRe)) {
    found.add(m[0]);
  }

  // Bracketed numeric citations like [1] or [2, 5] or [1-3]
  const numericRefRe = /\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]/g;
  for (const m of text.matchAll(numericRefRe)) {
    found.add(m[0]);
  }

  return Array.from(found);
}

function isCitationGrounded(
  citation: string,
  approvedCards: EvidenceCard[],
  references: ReferenceFile[],
  originalText: string
): boolean {
  // Citations carried verbatim from the original template unit stay grounded
  if (originalText && originalText.includes(citation)) return true;

  // Numeric citations [1], [2, 3]: valid if every referenced number <= approved evidence count
  if (citation.startsWith('[')) {
    const nums = Array.from(citation.matchAll(/\d+/g)).map((m) => Number(m[0]));
    if (nums.length > 0 && approvedCards.length > 0) {
      return nums.every((n) => n >= 1 && n <= approvedCards.length);
    }
    return false;
  }

  // Author-year citations: extract year and primary surname
  const yearMatch = citation.match(/(19|20)\d{2}/);
  const surnameMatch = citation.match(/\(([A-Z][A-Za-z'’-]+)/);
  if (!yearMatch || !surnameMatch) return false;

  const year = yearMatch[0];
  const surname = surnameMatch[1].toLowerCase();

  for (const card of approvedCards) {
    const hay = `${card.authorYear} ${card.citationText} ${card.journalOrSource}`.toLowerCase();
    if (hay.includes(surname) && hay.includes(year)) {
      return true;
    }
  }

  for (const ref of references) {
    const hay = `${ref.name} ${ref.text.slice(0, 20_000)}`.toLowerCase();
    if (hay.includes(surname) && hay.includes(year)) {
      return true;
    }
  }

  return false;
}

export interface UnitPrecisionContext {
  lockedEntities: LockedEntity[];
  evidenceCards: EvidenceCard[];
  references: ReferenceFile[];
  userDataNote?: string;
  isLockedOrKeptOriginal: boolean;
}

export function verifyUnitPrecision(
  unit: TextUnit,
  rewrittenText: string | undefined,
  ctx: UnitPrecisionContext
): UnitPrecisionResult {
  const originalWords = countWords(unit.text);

  // Kept-original or locked units are intentionally untouched
  if (ctx.isLockedOrKeptOriginal || rewrittenText === undefined || rewrittenText === unit.text) {
    return {
      unitId: unit.id,
      sectionId: unit.sectionId,
      pageNumber: unit.pageNumber,
      status: 'kept_original',
      originalWords,
      rewrittenWords: originalWords,
      driftPercent: 0,
      flags: [],
      ungroundedNumbers: [],
      groundedNumbers: [],
      droppedEntities: [],
      unverifiedCitations: [],
      verifiedCitations: [],
    };
  }

  const rewrittenWords = countWords(rewrittenText);
  const driftPercent =
    originalWords > 0
      ? Math.round(((rewrittenWords - originalWords) / originalWords) * 100)
      : 0;

  const flags: UnitPrecisionFlag[] = [];
  const approvedCards = ctx.evidenceCards.filter((c) => c.included);

  // 1. Placeholder detection
  const placeholderMatches = rewrittenText.match(
    new RegExp(PLACEHOLDER_RE.source, 'gi')
  );
  if (placeholderMatches && placeholderMatches.length > 0) {
    flags.push({
      kind: 'placeholder',
      label: 'Placeholder',
      detail: `Needs your verified input: ${Array.from(new Set(placeholderMatches)).slice(0, 2).join(', ')}`,
      tokens: Array.from(new Set(placeholderMatches)),
    });
  }

  // 2. Non-Latin script loss detection
  if (unit.scriptHint) {
    const hints = unit.scriptHint.split(/[\/,]/).map((h) => h.trim()).filter(Boolean);
    const lostScripts: string[] = [];
    for (const hint of hints) {
      const re = SCRIPT_RANGES[hint];
      if (re && re.test(unit.text) && !re.test(rewrittenText)) {
        lostScripts.push(hint);
      }
    }
    if (lostScripts.length > 0) {
      flags.push({
        kind: 'script_lost',
        label: 'Script Lost',
        detail: `Original ${lostScripts.join('/')} script is missing from rewritten text.`,
        tokens: lostScripts,
      });
    }
  }

  // 3. Dropped locked entity detection
  const droppedEntities: string[] = [];
  const lowerOrig = unit.text.toLowerCase();
  const lowerRewritten = rewrittenText.toLowerCase();
  for (const entity of ctx.lockedEntities) {
    if (!entity.locked) continue;
    const val = entity.value.trim();
    if (val.length < 2) continue;
    const lowerVal = val.toLowerCase();
    if (lowerOrig.includes(lowerVal) && !lowerRewritten.includes(lowerVal)) {
      droppedEntities.push(val);
    }
  }
  if (droppedEntities.length > 0) {
    flags.push({
      kind: 'dropped_entity',
      label: 'Dropped Entity',
      detail: `Locked name missing: ${droppedEntities.slice(0, 3).join(', ')}`,
      tokens: droppedEntities,
    });
  }

  // 4. Ungrounded numbers, percentages, p-values, sample sizes, years
  const groundingCorpus = buildGroundingNumericCorpus(
    ctx.evidenceCards,
    ctx.references,
    ctx.userDataNote,
    unit.text
  );
  const rewrittenNums = extractNumericTokens(rewrittenText);
  const groundedNumbers: string[] = [];
  const ungroundedNumbers: string[] = [];
  for (const num of rewrittenNums) {
    const norm = normalizeNumericToken(num);
    const bare = norm.replace(/^[pn][<>=≤≥]/, '').replace(/%$/, '');
    if (groundingCorpus.has(norm) || (bare && groundingCorpus.has(bare))) {
      groundedNumbers.push(num);
    } else {
      ungroundedNumbers.push(num);
    }
  }
  if (ungroundedNumbers.length > 0) {
    flags.push({
      kind: 'ungrounded_number',
      label: 'Unverified Figure',
      detail: `Not found in Evidence Sheet, notes, or original: ${ungroundedNumbers.slice(0, 4).join(', ')}`,
      tokens: ungroundedNumbers,
    });
  }

  // 5. Unverified in-text citations
  const citations = extractInTextCitations(rewrittenText);
  const verifiedCitations: string[] = [];
  const unverifiedCitations: string[] = [];
  for (const cite of citations) {
    if (isCitationGrounded(cite, approvedCards, ctx.references, unit.text)) {
      verifiedCitations.push(cite);
    } else {
      unverifiedCitations.push(cite);
    }
  }
  if (unverifiedCitations.length > 0) {
    flags.push({
      kind: 'unverified_citation',
      label: 'Unverified Citation',
      detail: `No matching approved source: ${unverifiedCitations.slice(0, 3).join(', ')}`,
      tokens: unverifiedCitations,
    });
  }

  // 6. Strict ±10% word-count drift (skip tiny headings / labels < 8 words)
  if (originalWords >= 8 && Math.abs(driftPercent) > 10) {
    const direction = driftPercent > 0 ? `+${driftPercent}%` : `${driftPercent}%`;
    flags.push({
      kind: 'length_drift',
      label: `Length Drift ${direction}`,
      detail: `${rewrittenWords} words vs ${originalWords} original (target ±10%).`,
    });
  }

  return {
    unitId: unit.id,
    sectionId: unit.sectionId,
    pageNumber: unit.pageNumber,
    status: flags.length > 0 ? 'flagged' : 'verified',
    originalWords,
    rewrittenWords,
    driftPercent,
    flags,
    ungroundedNumbers,
    groundedNumbers,
    droppedEntities,
    unverifiedCitations,
    verifiedCitations,
  };
}

export function verifyDocumentPrecision(
  template: TemplateDocument,
  manifest: PreservationManifest | null,
  rewrittenTexts: Record<string, string>,
  evidenceCards: EvidenceCard[],
  references: ReferenceFile[],
  editPolicy?: EditPolicy | null
): DocumentPrecisionSummary {
  const sectionMap = new Map(template.sections.map((s) => [s.id, s]));
  const lockedEntities = manifest?.lockedEntities ?? [];

  const byUnit: Record<string, UnitPrecisionResult> = {};
  const bySection: Record<string, { verified: number; flagged: number; keptOriginal: number }> = {};
  const flagCountsByKind: Record<PrecisionFlagKind, number> = {
    ungrounded_number: 0,
    dropped_entity: 0,
    unverified_citation: 0,
    length_drift: 0,
    script_lost: 0,
    placeholder: 0,
  };

  let verifiedCount = 0;
  let flaggedCount = 0;
  let keptOriginalCount = 0;
  const flaggedUnitIds: string[] = [];

  for (const sec of template.sections) {
    bySection[sec.id] = { verified: 0, flagged: 0, keptOriginal: 0 };
  }

  for (const unit of template.units) {
    const sec = sectionMap.get(unit.sectionId);
    const isLockedOrKeptOriginal = !isUnitEditable(unit, sec, editPolicy);

    const res = verifyUnitPrecision(unit, rewrittenTexts[unit.id], {
      lockedEntities,
      evidenceCards,
      references,
      userDataNote: sec?.userDataNote,
      isLockedOrKeptOriginal,
    });

    byUnit[unit.id] = res;
    if (!bySection[unit.sectionId]) {
      bySection[unit.sectionId] = { verified: 0, flagged: 0, keptOriginal: 0 };
    }

    if (res.status === 'verified') {
      verifiedCount += 1;
      bySection[unit.sectionId].verified += 1;
    } else if (res.status === 'flagged') {
      flaggedCount += 1;
      bySection[unit.sectionId].flagged += 1;
      flaggedUnitIds.push(unit.id);
      for (const f of res.flags) {
        flagCountsByKind[f.kind] += 1;
      }
    } else {
      keptOriginalCount += 1;
      bySection[unit.sectionId].keptOriginal += 1;
    }
  }

  return {
    byUnit,
    bySection,
    verifiedCount,
    flaggedCount,
    keptOriginalCount,
    flagCountsByKind,
    flaggedUnitIds,
  };
}
