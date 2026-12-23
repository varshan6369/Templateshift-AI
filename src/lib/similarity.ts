import type { ReferenceFile, TemplateDocument } from '../types/workspace';

export type SimilarityLevel = 'none' | 'low' | 'moderate' | 'high';

export interface SourceSimilaritySummary {
  fileId: string;
  fileName: string;
  isPrimaryCitationSource: boolean;
  matchedShingles: number;
  sharePercent: number;
  matchedUnitCount: number;
}

export interface UnitSimilarityResult {
  unitId: string;
  sectionId: string;
  sectionTitle: string;
  pageNumber: number;
  totalTokens: number;
  totalShingles: number;
  matchedShingles: number;
  scorePercent: number;
  longestRunWords: number;
  level: SimilarityLevel;
  topSourceName: string | null;
  matchedSourceIds: string[];
  matchedPhrases: string[];
}

export interface SimilarityReport {
  hasReferences: boolean;
  referenceCount: number;
  ngramSize: number;
  unitsChecked: number;
  totalShinglesChecked: number;
  matchedShinglesTotal: number;
  overallScorePercent: number;
  overallLevel: SimilarityLevel;
  flaggedUnitsCount: number;
  highRiskUnitsCount: number;
  bySource: SourceSimilaritySummary[];
  unitResults: Record<string, UnitSimilarityResult>;
  flaggedUnits: UnitSimilarityResult[];
  excludedQuotesAndRefs: boolean;
  computedAt: string;
}

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

const QUOTED_SPAN_RE = /(?:"([^"]{15,900})"|“([^”]{15,900})”)/g;

/**
 * Strips quoted passages (15+ chars) when excludeQuotes is enabled so properly
 * quoted evidence does not inflate estimated source overlap.
 */
function stripQuotedPassages(text: string): string {
  return text.replace(QUOTED_SPAN_RE, ' ');
}

/**
 * Splits raw unit text into safe plain-text and matched-phrase segments for inline
 * JSX highlighting without using raw HTML injection.
 */
export function getMatchedHighlightSegments(
  text: string,
  matchedPhrases: string[]
): HighlightSegment[] {
  if (!text || matchedPhrases.length === 0) {
    return [{ text, matched: false }];
  }
  const lowerText = text.toLowerCase();
  const spans: Array<{ start: number; end: number }> = [];

  for (const rawPhrase of matchedPhrases) {
    const clean = rawPhrase.replace(/…+$/g, '').trim();
    if (clean.length < 10) continue;
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length < 3) continue;
    // Allow flexible punctuation/whitespace between matched normalized words
    const escapedWords = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const flexibleRe = new RegExp(escapedWords.join('[^\\p{L}\\p{M}\\p{N}]+'), 'giu');
    let m: RegExpExecArray | null;
    while ((m = flexibleRe.exec(lowerText)) !== null) {
      spans.push({ start: m.index, end: m.index + m[0].length });
      if (m[0].length === 0) break;
    }
  }

  if (spans.length === 0) {
    return [{ text, matched: false }];
  }

  spans.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [spans[0]];
  for (let i = 1; i < spans.length; i++) {
    const prev = merged[merged.length - 1];
    if (spans[i].start <= prev.end) {
      prev.end = Math.max(prev.end, spans[i].end);
    } else {
      merged.push(spans[i]);
    }
  }

  const out: HighlightSegment[] = [];
  let cursor = 0;
  for (const sp of merged) {
    if (sp.start > cursor) {
      out.push({ text: text.slice(cursor, sp.start), matched: false });
    }
    out.push({ text: text.slice(sp.start, sp.end), matched: true });
    cursor = sp.end;
  }
  if (cursor < text.length) {
    out.push({ text: text.slice(cursor), matched: false });
  }
  return out;
}

const TOKEN_SPLIT_RE = /[^\p{L}\p{M}\p{N}]+/u;

/**
 * Splits text into lowercase Unicode word/number tokens so both Latin and
 * non-Latin academic scripts (e.g., Tamil, Devanagari, accented European scripts)
 * can be compared consistently.
 */
export function normalizeSimilarityTokens(text: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(TOKEN_SPLIT_RE)
    .filter((tok) => tok.length > 0);
}

/**
 * Builds a Set of contiguous n-gram word shingles from normalized tokens.
 */
export function buildNgramSet(tokens: string[], ngramSize = 5): Set<string> {
  const set = new Set<string>();
  if (tokens.length < ngramSize || ngramSize < 2) return set;
  for (let i = 0; i <= tokens.length - ngramSize; i++) {
    set.add(tokens.slice(i, i + ngramSize).join(' '));
  }
  return set;
}

export function classifySimilarityLevel(
  scorePercent: number,
  longestRunWords: number
): SimilarityLevel {
  if (scorePercent >= 30 || longestRunWords >= 10) return 'high';
  if (scorePercent >= 12 || longestRunWords >= 6) return 'moderate';
  if (scorePercent > 0) return 'low';
  return 'none';
}

function extractMergedMatchedPhrases(
  tokens: string[],
  matchedStarts: number[],
  ngramSize: number,
  maxPhrases = 5
): { phrases: string[]; longestRunWords: number } {
  if (matchedStarts.length === 0) {
    return { phrases: [], longestRunWords: 0 };
  }

  const ranges: Array<{ start: number; end: number }> = [];
  let curStart = matchedStarts[0];
  let curEnd = matchedStarts[0] + ngramSize;

  for (let i = 1; i < matchedStarts.length; i++) {
    const s = matchedStarts[i];
    const e = s + ngramSize;
    if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      ranges.push({ start: curStart, end: curEnd });
      curStart = s;
      curEnd = e;
    }
  }
  ranges.push({ start: curStart, end: curEnd });

  let longestRunWords = 0;
  for (const r of ranges) {
    const len = r.end - r.start;
    if (len > longestRunWords) longestRunWords = len;
  }

  // Show longest matching spans first for quick review
  ranges.sort((a, b) => b.end - b.start - (a.end - a.start));
  const phrases = ranges.slice(0, maxPhrases).map((r) => {
    const slice = tokens.slice(r.start, r.end);
    const maxWords = 18;
    if (slice.length > maxWords) {
      return `${slice.slice(0, maxWords).join(' ')}…`;
    }
    return slice.join(' ');
  });

  return { phrases, longestRunWords };
}

export interface ReferenceNgramIndex {
  ngramSize: number;
  sourceMeta: Array<{ fileId: string; fileName: string; isPrimaryCitationSource: boolean }>;
  shingleToSources: Map<string, number[]>;
}

/**
 * Pre-indexes uploaded research papers once so unit-level similarity checks run in real time
 * as the student edits text in the Review & Export editor.
 */
export function buildReferenceNgramIndex(
  references: ReferenceFile[],
  ngramSize = 5
): ReferenceNgramIndex {
  const sourceMeta = references.map((r) => ({
    fileId: r.id,
    fileName: r.name,
    isPrimaryCitationSource: r.isPrimaryCitationSource,
  }));
  const shingleToSources = new Map<string, number[]>();

  for (let sIdx = 0; sIdx < references.length; sIdx++) {
    const raw = references[sIdx].text;
    if (!raw || !raw.trim()) continue;
    const tokens = normalizeSimilarityTokens(raw);
    if (tokens.length < ngramSize) continue;

    // Track locally seen shingles so each source index is recorded at most once per shingle
    const seen = new Set<string>();
    for (let i = 0; i <= tokens.length - ngramSize; i++) {
      const shingle = tokens.slice(i, i + ngramSize).join(' ');
      if (seen.has(shingle)) continue;
      seen.add(shingle);
      const list = shingleToSources.get(shingle);
      if (list) {
        list.push(sIdx);
      } else {
        shingleToSources.set(shingle, [sIdx]);
      }
    }
  }

  return { ngramSize, sourceMeta, shingleToSources };
}

export interface SimilarityOptions {
  excludeQuotesAndRefs?: boolean;
}

/**
 * Computes a real-time local similarity report comparing eligible rewritten units
 * against uploaded research papers using word n-gram shingle overlap.
 */
export function computeSimilarityReport(
  template: TemplateDocument,
  rewrittenTexts: Record<string, string>,
  references: ReferenceFile[],
  ngramSize = 5,
  precomputedIndex?: ReferenceNgramIndex,
  options?: SimilarityOptions
): SimilarityReport {
  const excludeQuotesAndRefs = options?.excludeQuotesAndRefs ?? true;
  const nonEmptyRefs = references.filter((r) => r.text && r.text.trim().length > 0);
  if (nonEmptyRefs.length === 0) {
    return {
      hasReferences: false,
      referenceCount: 0,
      ngramSize,
      unitsChecked: 0,
      totalShinglesChecked: 0,
      matchedShinglesTotal: 0,
      overallScorePercent: 0,
      overallLevel: 'none',
      flaggedUnitsCount: 0,
      highRiskUnitsCount: 0,
      bySource: [],
      unitResults: {},
      flaggedUnits: [],
      excludedQuotesAndRefs: excludeQuotesAndRefs,
      computedAt: new Date().toISOString(),
    };
  }

  const index = precomputedIndex ?? buildReferenceNgramIndex(nonEmptyRefs, ngramSize);
  const sectionById = new Map(template.sections.map((s) => [s.id, s]));

  const sourceMatchedShingles = new Array<number>(index.sourceMeta.length).fill(0);
  const sourceMatchedUnits = new Array<number>(index.sourceMeta.length).fill(0);

  const unitResults: Record<string, UnitSimilarityResult> = {};
  const flaggedUnits: UnitSimilarityResult[] = [];

  let unitsChecked = 0;
  let totalShinglesChecked = 0;
  let matchedShinglesTotal = 0;
  let maxLongestRun = 0;

  for (const unit of template.units) {
    if (unit.locked) continue;
    if (unit.kind === 'header' || unit.kind === 'footer') continue;

    const section = sectionById.get(unit.sectionId);
    if (
      section?.keepOriginalUnchanged ||
      (section?.sensitive && section.sensitiveAction === 'keep_original')
    ) {
      continue;
    }
    if (excludeQuotesAndRefs && section?.kind === 'references') {
      continue;
    }

    const rawEffective =
      typeof rewrittenTexts[unit.id] === 'string' ? rewrittenTexts[unit.id] : unit.text;
    const effectiveText = excludeQuotesAndRefs
      ? stripQuotedPassages(rawEffective)
      : rawEffective;
    const tokens = normalizeSimilarityTokens(effectiveText);
    if (tokens.length < index.ngramSize) continue;

    const totalShingles = tokens.length - index.ngramSize + 1;
    unitsChecked += 1;
    totalShinglesChecked += totalShingles;

    const matchedStarts: number[] = [];
    const perSourceHits = new Map<number, number>();

    for (let i = 0; i < totalShingles; i++) {
      const shingle = tokens.slice(i, i + index.ngramSize).join(' ');
      const sources = index.shingleToSources.get(shingle);
      if (sources && sources.length > 0) {
        matchedStarts.push(i);
        for (const sIdx of sources) {
          perSourceHits.set(sIdx, (perSourceHits.get(sIdx) ?? 0) + 1);
          sourceMatchedShingles[sIdx] += 1;
        }
      }
    }

    const matchedShingles = matchedStarts.length;
    matchedShinglesTotal += matchedShingles;

    let topSourceIdx: number | null = null;
    let topSourceHits = 0;
    const matchedSourceIds: string[] = [];
    for (const [sIdx, hits] of perSourceHits.entries()) {
      sourceMatchedUnits[sIdx] += 1;
      matchedSourceIds.push(index.sourceMeta[sIdx].fileId);
      if (hits > topSourceHits) {
        topSourceHits = hits;
        topSourceIdx = sIdx;
      }
    }

    const { phrases, longestRunWords } = extractMergedMatchedPhrases(
      tokens,
      matchedStarts,
      index.ngramSize
    );
    if (longestRunWords > maxLongestRun) maxLongestRun = longestRunWords;

    const scorePercent =
      totalShingles > 0 ? Math.round((matchedShingles / totalShingles) * 1000) / 10 : 0;
    const level = classifySimilarityLevel(scorePercent, longestRunWords);

    const result: UnitSimilarityResult = {
      unitId: unit.id,
      sectionId: unit.sectionId,
      sectionTitle: section?.title ?? 'Document',
      pageNumber: unit.pageNumber,
      totalTokens: tokens.length,
      totalShingles,
      matchedShingles,
      scorePercent,
      longestRunWords,
      level,
      topSourceName: topSourceIdx !== null ? index.sourceMeta[topSourceIdx].fileName : null,
      matchedSourceIds,
      matchedPhrases: phrases,
    };

    unitResults[unit.id] = result;
    if (level === 'moderate' || level === 'high') {
      flaggedUnits.push(result);
    }
  }

  flaggedUnits.sort((a, b) => {
    if (b.scorePercent !== a.scorePercent) return b.scorePercent - a.scorePercent;
    return b.longestRunWords - a.longestRunWords;
  });

  const overallScorePercent =
    totalShinglesChecked > 0
      ? Math.round((matchedShinglesTotal / totalShinglesChecked) * 1000) / 10
      : 0;
  const overallLevel = classifySimilarityLevel(overallScorePercent, maxLongestRun >= 15 ? maxLongestRun : 0);

  const bySource: SourceSimilaritySummary[] = index.sourceMeta
    .map((meta, sIdx) => ({
      fileId: meta.fileId,
      fileName: meta.fileName,
      isPrimaryCitationSource: meta.isPrimaryCitationSource,
      matchedShingles: sourceMatchedShingles[sIdx],
      sharePercent:
        totalShinglesChecked > 0
          ? Math.round((sourceMatchedShingles[sIdx] / totalShinglesChecked) * 1000) / 10
          : 0,
      matchedUnitCount: sourceMatchedUnits[sIdx],
    }))
    .sort((a, b) => b.matchedShingles - a.matchedShingles);

  return {
    hasReferences: true,
    referenceCount: nonEmptyRefs.length,
    ngramSize: index.ngramSize,
    unitsChecked,
    totalShinglesChecked,
    matchedShinglesTotal,
    overallScorePercent,
    overallLevel,
    flaggedUnitsCount: flaggedUnits.length,
    highRiskUnitsCount: flaggedUnits.filter((u) => u.level === 'high').length,
    bySource,
    unitResults,
    flaggedUnits,
    excludedQuotesAndRefs: excludeQuotesAndRefs,
    computedAt: new Date().toISOString(),
  };
}
