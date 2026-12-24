import type {
  EditPolicy,
  EvidenceCard,
  LockedEntity,
  ReferenceFile,
  TemplateSection,
  TextUnit,
} from '../types/workspace';
import { verifyUnitPrecision } from './precisionVerifier.ts';
import { isUnitEditable } from './editControls.ts';

const WORD = /[\p{L}\p{M}\p{N}_]/u.source;
const ALNUM = /[\p{L}\p{N}_]/u.source;
const WS = /\s+/.source;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function buildTermRegex(term: string): RegExp {
  const trimmed = term.trim();
  const escaped = escapeRegex(trimmed).replace(/\s+/g, WS);
  const prefix = /^[\p{L}\p{M}\p{N}_]/u.test(trimmed) ? `(?<!${WORD})` : '';
  const suffix = /[\p{L}\p{M}\p{N}_]$/u.test(trimmed)
    ? `(?!${WORD})`
    : /[+#]$/u.test(trimmed)
      ? `(?!${ALNUM})`
      : '';
  return new RegExp(`${prefix}${escaped}${suffix}`, 'giu');
}

export function findLeakedBannedTerms(text: string, bannedTerms: string[]): string[] {
  if (!text || bannedTerms.length === 0) return [];
  const leaked: string[] = [];
  for (const raw of bannedTerms) {
    const term = raw.trim();
    if (!term) continue;
    const re = buildTermRegex(term);
    if (re.test(text)) {
      leaked.push(term);
    }
  }
  return leaked;
}

function extractTokens(text: string): Set<string> {
  const out = new Set<string>();
  const matches = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu);
  if (!matches) return out;
  for (const m of matches) out.add(m);
  return out;
}

export interface PromptContextSelectionInput {
  units: Array<{ id: string; text: string; wordCount?: number }>;
  lockedEntities: string[];
  bannedTerms: string[];
  evidenceCards: Array<Record<string, unknown>>;
  sectionKind?: string;
}

export interface PromptContextSelectionResult {
  relevantLockedEntities: string[];
  relevantBannedTerms: string[];
  relevantEvidenceCards: Array<Record<string, unknown>>;
}

/**
 * Prunes prompt lists per batch so tokens stay compact (faster inference + tighter model focus)
 * while retaining 100% of entities/banned terms appearing in the batch plus top context items.
 */
export function selectRelevantPromptContext(
  input: PromptContextSelectionInput
): PromptContextSelectionResult {
  const batchText = input.units.map((u) => u.text).join('\n');
  const batchLower = batchText.toLowerCase();
  const totalWords = input.units.reduce(
    (sum, u) => sum + (Number(u.wordCount) || u.text.trim().split(/\s+/).filter(Boolean).length),
    0
  );

  // 1. Locked entities: always keep every entity mentioned in this batch + up to 8 context entities
  const matchedEntities: string[] = [];
  const fallbackEntities: string[] = [];
  for (const raw of input.lockedEntities) {
    const val = raw.trim();
    if (!val) continue;
    if (batchLower.includes(val.toLowerCase())) {
      matchedEntities.push(val);
    } else {
      fallbackEntities.push(val);
    }
  }
  const relevantLockedEntities =
    matchedEntities.length + fallbackEntities.length <= 16
      ? [...matchedEntities, ...fallbackEntities]
      : [...matchedEntities, ...fallbackEntities.slice(0, Math.max(4, 16 - matchedEntities.length))];

  // 2. Banned terms: keep every term appearing in this batch + top 12 core terms to guard against invention
  const matchedBanned: string[] = [];
  const coreBanned: string[] = [];
  for (const raw of input.bannedTerms) {
    const term = raw.trim();
    if (!term) continue;
    if (batchLower.includes(term.toLowerCase())) {
      matchedBanned.push(term);
    } else {
      coreBanned.push(term);
    }
  }
  const relevantBannedTerms =
    matchedBanned.length + coreBanned.length <= 20
      ? [...matchedBanned, ...coreBanned]
      : [...matchedBanned, ...coreBanned.slice(0, Math.max(8, 20 - matchedBanned.length))];

  // 3. Evidence cards: skip on front-matter/header-footer/tiny labels; rank top 8 for chapters
  const approved = input.evidenceCards.filter((c) => Boolean(c.included));
  if (
    input.sectionKind === 'front_matter' ||
    input.sectionKind === 'header_footer' ||
    totalWords < 20 ||
    approved.length === 0
  ) {
    return {
      relevantLockedEntities,
      relevantBannedTerms,
      relevantEvidenceCards: [],
    };
  }

  if (approved.length <= 8) {
    return {
      relevantLockedEntities,
      relevantBannedTerms,
      relevantEvidenceCards: approved,
    };
  }

  const batchTokens = extractTokens(batchText);
  const scored = approved.map((card, idx) => {
    const hay = `${String(card.keyFact || '')} ${String(card.sampleOrStat || '')} ${String(card.journalOrSource || '')}`;
    let overlap = 0;
    for (const tok of extractTokens(hay)) {
      if (batchTokens.has(tok)) overlap += 1;
    }
    const verifiedBonus = card.verified ? 0.5 : 0;
    return { card, idx, score: overlap + verifiedBonus };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return {
    relevantLockedEntities,
    relevantBannedTerms,
    relevantEvidenceCards: scored.slice(0, 8).map((s) => s.card),
  };
}

export interface UnitRepairTarget {
  id: string;
  originalText: string;
  currentText: string;
  wordCount: number;
  scriptHint?: string;
  issues: string[];
  violationCount: number;
}

export interface FindRepairTargetsInput {
  units: Array<{ id: string; kind: string; wordCount: number; scriptHint?: string; text: string }>;
  replacements: Record<string, string>;
  lockedEntities: string[];
  bannedTerms: string[];
  evidenceCards: Array<Record<string, unknown>>;
  referenceExcerpts?: Array<{ fileName: string; isPrimary: boolean; text: string }>;
  userDataNote?: string;
  sectionKind?: string;
  rewriteMode?: string;
  maxTargets?: number;
}

function toLockedEntities(values: string[]): LockedEntity[] {
  return values.map((value, i) => ({
    id: `le-${i}`,
    value,
    category: 'institution',
    locked: true,
  }));
}

function toEvidenceCards(rawCards: Array<Record<string, unknown>>): EvidenceCard[] {
  return rawCards.map((c, i) => ({
    id: String(c.id || `ev-${i}`),
    keyFact: String(c.keyFact || ''),
    sampleOrStat: c.sampleOrStat ? String(c.sampleOrStat) : undefined,
    authorYear: String(c.authorYear || ''),
    journalOrSource: String(c.journalOrSource || ''),
    citationText: String(c.citationText || ''),
    sourceType: 'web_search',
    included: c.included !== false,
    verified: Boolean(c.verified),
  }));
}

function toReferenceFiles(
  excerpts: Array<{ fileName: string; isPrimary: boolean; text: string }> | undefined
): ReferenceFile[] {
  if (!excerpts || excerpts.length === 0) return [];
  return excerpts.map((r, i) => ({
    id: `ref-${i}`,
    name: r.fileName,
    format: 'txt',
    sizeBytes: r.text.length,
    wordCount: 0,
    pageCount: 1,
    text: r.text,
    isPrimaryCitationSource: r.isPrimary,
    extractedAt: '',
  }));
}

export function evaluateUnitCandidate(
  unit: { id: string; kind: string; wordCount: number; scriptHint?: string; text: string },
  candidateText: string | undefined,
  ctx: {
    lockedEntities: LockedEntity[];
    bannedTerms: string[];
    evidenceCards: EvidenceCard[];
    references: ReferenceFile[];
    userDataNote?: string;
    sectionKind?: string;
    rewriteMode?: string;
  }
): { violationCount: number; issues: string[] } {
  if (!candidateText || !candidateText.trim()) {
    return { violationCount: 3, issues: ['Missing or empty replacement text'] };
  }

  const textUnit: TextUnit = {
    id: unit.id,
    sourceFile: 'word/document.xml',
    pageNumber: 1,
    sectionId: 'batch',
    kind: (unit.kind as TextUnit['kind']) || 'paragraph',
    text: unit.text,
    wordCount: unit.wordCount || unit.text.trim().split(/\s+/).filter(Boolean).length,
    scriptHint: unit.scriptHint,
  };

  const precision = verifyUnitPrecision(textUnit, candidateText, {
    lockedEntities: ctx.lockedEntities,
    evidenceCards: ctx.evidenceCards,
    references: ctx.references,
    userDataNote: ctx.userDataNote,
    isLockedOrKeptOriginal: false,
  });

  const leaked = findLeakedBannedTerms(candidateText, ctx.bannedTerms);
  const issues: string[] = [];
  let violationCount = 0;

  if (leaked.length > 0) {
    violationCount += leaked.length * 2;
    issues.push(`Purge banned old-topic term(s): ${leaked.slice(0, 5).join(', ')}`);
  }

  for (const flag of precision.flags) {
    if (flag.kind === 'placeholder') continue;
    if (flag.kind === 'dropped_entity') {
      violationCount += (flag.tokens?.length || 1) * 2;
      issues.push(`Restore locked name(s) verbatim: ${(flag.tokens || []).slice(0, 3).join(', ')}`);
    } else if (flag.kind === 'script_lost') {
      violationCount += 2;
      issues.push(`Write in original ${unit.scriptHint || 'non-Latin'} script`);
    } else if (flag.kind === 'ungrounded_number') {
      violationCount += flag.tokens?.length || 1;
      issues.push(
        ctx.sectionKind === 'results_primary_data' && !ctx.userDataNote
          ? `Replace unverified figure(s) (${(flag.tokens || []).slice(0, 3).join(', ')}) with [Insert your collected data]`
          : `Replace unverified figure(s) (${(flag.tokens || []).slice(0, 3).join(', ')}) with Evidence Sheet data or [Verify local figure]`
      );
    } else if (flag.kind === 'unverified_citation') {
      violationCount += flag.tokens?.length || 1;
      issues.push(
        `Remove or replace unverified citation(s) (${(flag.tokens || []).slice(0, 2).join(', ')}) with Approved Evidence citations only`
      );
    } else if (
      flag.kind === 'length_drift' &&
      ctx.rewriteMode !== 'shorten' &&
      textUnit.wordCount >= 12 &&
      Math.abs(precision.driftPercent) > 18
    ) {
      violationCount += 1;
      const minW = Math.max(1, Math.floor(textUnit.wordCount * 0.9));
      const maxW = Math.ceil(textUnit.wordCount * 1.1);
      issues.push(`Adjust length from ${precision.rewrittenWords} words to ${minW}–${maxW} words`);
    }
  }

  return { violationCount, issues };
}

/**
 * Finds units in a completed rewrite batch that fail leakage or precision rules so only those
 * failing units receive a single fast server-side micro-repair pass.
 */
export function findBatchUnitRepairTargets(input: FindRepairTargetsInput): {
  targets: UnitRepairTarget[];
  scoreByUnitId: Record<string, number>;
} {
  const lockedEntities = toLockedEntities(input.lockedEntities);
  const evidenceCards = toEvidenceCards(input.evidenceCards);
  const references = toReferenceFiles(input.referenceExcerpts);
  const maxTargets = input.maxTargets ?? 12;

  const targets: UnitRepairTarget[] = [];
  const scoreByUnitId: Record<string, number> = {};

  for (const unit of input.units) {
    const currentText = input.replacements[unit.id];
    const evalRes = evaluateUnitCandidate(unit, currentText, {
      lockedEntities,
      bannedTerms: input.bannedTerms,
      evidenceCards,
      references,
      userDataNote: input.userDataNote,
      sectionKind: input.sectionKind,
      rewriteMode: input.rewriteMode,
    });
    scoreByUnitId[unit.id] = evalRes.violationCount;
    if (evalRes.violationCount > 0) {
      targets.push({
        id: unit.id,
        originalText: unit.text,
        currentText: currentText ?? unit.text,
        wordCount: unit.wordCount || unit.text.trim().split(/\s+/).filter(Boolean).length,
        scriptHint: unit.scriptHint,
        issues: evalRes.issues,
        violationCount: evalRes.violationCount,
      });
    }
  }

  targets.sort((a, b) => b.violationCount - a.violationCount);
  return {
    targets: targets.slice(0, maxTargets),
    scoreByUnitId,
  };
}

export interface PackedSectionRewriteJob {
  jobId: string;
  sections: TemplateSection[];
  sectionIds: string[];
  primarySection: TemplateSection;
  units: TextUnit[];
  isMultiSection: boolean;
}

/**
 * Packs consecutive small editable sections (e.g., Abstract, Need for Study, Objectives,
 * Operational Definitions, Assumptions) into a single rewrite job so they share one prompt
 * and finish in 1 API call instead of 8-15 separate roundtrips.
 * Primary results sections, headers/footers, locked sections, and >15-unit chapters stay isolated.
 */
export function packSectionsIntoRewriteJobs(
  pendingSections: TemplateSection[],
  allUnits: TextUnit[],
  isLexical: (text: string) => boolean,
  maxJobUnits = 32,
  maxJobChars = 16_000,
  smallSectionUnitThreshold = 14,
  editPolicy?: EditPolicy | null
): PackedSectionRewriteJob[] {
  const secById = new Map(pendingSections.map((s) => [s.id, s]));
  const unitsBySection = new Map<string, TextUnit[]>();
  for (const u of allUnits) {
    const sec = secById.get(u.sectionId);
    if (!isUnitEditable(u, sec, editPolicy) || !isLexical(u.text)) continue;
    const arr = unitsBySection.get(u.sectionId) ?? [];
    arr.push(u);
    unitsBySection.set(u.sectionId, arr);
  }

  const jobs: PackedSectionRewriteJob[] = [];
  let packedSections: TemplateSection[] = [];
  let packedUnits: TextUnit[] = [];
  let packedChars = 0;

  const isPackableKind = (kind: TemplateSection['kind']) =>
    kind !== 'results_primary_data' && kind !== 'header_footer';

  const flushPacked = () => {
    if (packedSections.length === 0) return;
    jobs.push({
      jobId: `job-${packedSections[0].id}-${packedSections.length}`,
      sections: packedSections,
      sectionIds: packedSections.map((s) => s.id),
      primarySection: packedSections[0],
      units: packedUnits,
      isMultiSection: packedSections.length > 1,
    });
    packedSections = [];
    packedUnits = [];
    packedChars = 0;
  };

  for (const sec of pendingSections) {
    const isSkipped = Boolean(
      sec.keepOriginalUnchanged || (sec.sensitive && sec.sensitiveAction === 'keep_original')
    );
    const secUnits = unitsBySection.get(sec.id) ?? [];

    if (isSkipped || secUnits.length === 0) {
      flushPacked();
      jobs.push({
        jobId: `job-${sec.id}`,
        sections: [sec],
        sectionIds: [sec.id],
        primarySection: sec,
        units: secUnits,
        isMultiSection: false,
      });
      continue;
    }

    const secChars = secUnits.reduce((sum, u) => sum + u.text.length, 0);
    const canPack =
      isPackableKind(sec.kind) &&
      secUnits.length <= smallSectionUnitThreshold &&
      secChars <= maxJobChars * 0.65 &&
      !sec.userDataNote;

    if (!canPack) {
      flushPacked();
      jobs.push({
        jobId: `job-${sec.id}`,
        sections: [sec],
        sectionIds: [sec.id],
        primarySection: sec,
        units: secUnits,
        isMultiSection: false,
      });
      continue;
    }

    if (
      packedSections.length > 0 &&
      (packedUnits.length + secUnits.length > maxJobUnits || packedChars + secChars > maxJobChars)
    ) {
      flushPacked();
    }

    packedSections.push(sec);
    packedUnits.push(...secUnits);
    packedChars += secChars;
  }

  flushPacked();
  return jobs;
}
