import type {
  AuditEntityCheck,
  AuditLeakageItem,
  AuditPlaceholderItem,
  AuditResult,
  AuditSensitiveWarning,
  EditPolicy,
  EvidenceCard,
  PreservationManifest,
  ReferenceFile,
  TemplateDocument,
} from '../types/workspace';
import { isUnitEditable } from './editControls';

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

function countOccurrences(haystack: string, needle: string): number {
  const trimmed = needle.trim();
  if (!trimmed) return 0;
  const regex = buildTermRegex(trimmed);
  const matches = haystack.match(regex);
  return matches ? matches.length : 0;
}

function extractSnippet(text: string, term: string, maxLen = 140): string {
  const trimmed = term.trim();
  if (!trimmed) return text.slice(0, maxLen);
  const regex = buildTermRegex(trimmed);
  const match = regex.exec(text);
  const idx = match ? match.index : text.toLowerCase().indexOf(trimmed.toLowerCase());
  const matchLen = match ? match[0].length : trimmed.length;
  if (idx === -1) return text.slice(0, maxLen);
  const start = Math.max(0, idx - 45);
  const end = Math.min(text.length, idx + matchLen + 65);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function auditDocument(
  template: TemplateDocument,
  manifest: PreservationManifest | null,
  rewrittenTexts: Record<string, string>,
  evidenceCards: EvidenceCard[] = [],
  editPolicy?: EditPolicy | null
): AuditResult {
  const sectionById = new Map(template.sections.map((s) => [s.id, s]));
  const leakages: AuditLeakageItem[] = [];
  const placeholders: AuditPlaceholderItem[] = [];

  let fullOriginal = '';
  let fullRewritten = '';
  let rewrittenUnits = 0;

  const placeholderRegex =
    /\[Insert[^\]]*\]|\[Replace[^\]]*\]|\[Upload[^\]]*\]|\[Attach[^\]]*\]|\[Verify[^\]]*\]/i;

  for (const unit of template.units) {
    const section = sectionById.get(unit.sectionId);
    const sectionTitle = section?.title ?? 'Document';
    const unitEditable = isUnitEditable(unit, section, editPolicy);
    const originalText = unit.text;
    const effectiveText =
      unitEditable && typeof rewrittenTexts[unit.id] === 'string'
        ? rewrittenTexts[unit.id]
        : originalText;

    if (
      unitEditable &&
      typeof rewrittenTexts[unit.id] === 'string' &&
      rewrittenTexts[unit.id] !== originalText
    ) {
      rewrittenUnits += 1;
    }

    fullOriginal += `\n${originalText}`;
    fullRewritten += `\n${effectiveText}`;

    if (placeholderRegex.test(effectiveText)) {
      placeholders.push({
        unitId: unit.id,
        sectionId: unit.sectionId,
        sectionTitle,
        pageNumber: unit.pageNumber,
        text: effectiveText.slice(0, 180),
      });
    }

    if (manifest && unitEditable) {

      for (const banned of manifest.bannedTerms) {
        if (!banned.active || banned.term.trim().length < 2) continue;
        const count = countOccurrences(effectiveText, banned.term);
        if (count > 0) {
          leakages.push({
            id: `leak-${unit.id}-${banned.id}`,
            term: banned.term,
            unitId: unit.id,
            sectionId: unit.sectionId,
            sectionTitle,
            pageNumber: unit.pageNumber,
            snippet: extractSnippet(effectiveText, banned.term),
          });
        }
      }
    }
  }

  const entityChecks: AuditEntityCheck[] = [];
  if (manifest) {
    for (const entity of manifest.lockedEntities) {
      if (!entity.locked || !entity.value.trim()) continue;
      const occurrencesOriginal = countOccurrences(fullOriginal, entity.value);
      const occurrencesRewritten = countOccurrences(fullRewritten, entity.value);
      const present =
        occurrencesRewritten >= Math.min(1, occurrencesOriginal) && occurrencesRewritten > 0;
      entityChecks.push({
        entityId: entity.id,
        value: entity.value,
        category: entity.category,
        present: occurrencesOriginal === 0 ? true : present,
        occurrencesOriginal,
        occurrencesRewritten,
      });
    }
  }

  const tableMismatchDetails: string[] = [];
  for (const tbl of template.tables) {
    if (tbl.rows <= 0 || tbl.cols <= 0) {
      tableMismatchDetails.push(`Table ${tbl.id} has empty geometry.`);
    }
  }

  const lockedAssets = template.assets.filter(
    (a) => a.category === 'LOGO_SEAL' || a.category === 'OFFICIAL_SCAN'
  );
  const lockedAssetsIntact = lockedAssets.filter((a) => a.action !== 'replace_placeholder').length;

  const entitiesIntact = entityChecks.filter((e) => e.present).length;
  const lockedVisualsTotal = entityChecks.length + lockedAssets.length;
  const lockedVisualsIntact = entitiesIntact + lockedAssetsIntact;

  const mediaExportCount = template.assets.filter(
    (a) =>
      a.action !== 'replace_placeholder' ||
      Boolean(a.replacementDataUrl || a.replacementSvgSpec)
  ).length;

  const officialPlaceholders = template.assets.filter(
    (a) => a.category === 'OFFICIAL_SCAN' && a.action === 'replace_placeholder' && !a.replacementDataUrl
  ).length;

  const sensitiveTitleRe =
    /\b(ethics|irb|institutional review|consent|declaration|certificate|approval|signature|participant|interview transcript|primary data|raw data|survey results)\b/i;

  const unlockedSensitiveSections: AuditSensitiveWarning[] = [];
  for (const sec of template.sections) {
    const isFrozen = Boolean(
      sec.keepOriginalUnchanged || (sec.sensitive && sec.sensitiveAction === 'keep_original')
    );
    if (isFrozen) continue;

    const looksSensitive =
      Boolean(sec.sensitive) ||
      sec.kind === 'results_primary_data' ||
      sec.kind === 'certificate_or_approval' ||
      sensitiveTitleRe.test(sec.title);

    if (looksSensitive) {
      unlockedSensitiveSections.push({
        sectionId: sec.id,
        sectionTitle: sec.title,
        pageNumber: sec.pageStart,
        kind: sec.kind,
        reason:
          sec.sensitiveReason ||
          (sec.kind === 'results_primary_data'
            ? 'Contains primary study results — lock or supply your own verified data.'
            : 'Appears to contain ethics, consent, approval, or signature content.'),
      });
    }
  }

  const includedCards = evidenceCards.filter((c) => c.included);
  const evidenceSourcesLinked = includedCards.length;
  const verifiedCitationsCount = includedCards.filter(
    (c) =>
      c.verificationStatus === 'pubmed_verified' ||
      c.verificationStatus === 'crossref_verified'
  ).length;

  return {
    leakages,
    entityChecks,
    placeholders,
    unlockedSensitiveSections,
    mediaOriginalCount: template.assets.filter((a) => !a.isSnippedFromPdf).length,
    mediaExportCount,
    lockedVisualsTotal,
    lockedVisualsIntact,
    evidenceSourcesLinked,
    verifiedCitationsCount,
    studentActionItemsCount: placeholders.length + officialPlaceholders,
    tablesOriginalCount: template.tables.length,
    tablesIntact: tableMismatchDetails.length === 0,
    tableMismatchDetails,
    totalUnits: template.units.length,
    rewrittenUnits,
    checkedAt: new Date().toISOString(),
  };
}

export interface ReferenceChunk {
  fileId: string;
  fileName: string;
  isPrimary: boolean;
  index: number;
  text: string;
}

export function chunkReferenceFiles(
  files: ReferenceFile[],
  chunkSizeChars = 1800,
  overlapChars = 200
): ReferenceChunk[] {
  const chunks: ReferenceChunk[] = [];
  for (const file of files) {
    const clean = file.text.trim();
    if (!clean) continue;
    let start = 0;
    let idx = 0;
    while (start < clean.length) {
      const end = Math.min(clean.length, start + chunkSizeChars);
      chunks.push({
        fileId: file.id,
        fileName: file.name,
        isPrimary: file.isPrimaryCitationSource,
        index: idx++,
        text: clean.slice(start, end),
      });
      if (end >= clean.length) break;
      start = end - overlapChars;
    }
  }
  return chunks;
}

export function selectRelevantChunks(
  chunks: ReferenceChunk[],
  query: string,
  maxChunks = 5,
  maxChars = 7500
): ReferenceChunk[] {
  if (chunks.length === 0) return [];
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);

  const scored = chunks.map((chunk) => {
    const lower = chunk.text.toLowerCase();
    let score = chunk.isPrimary ? 2.5 : 0;
    for (const term of terms) {
      if (lower.includes(term)) score += 1;
    }
    return { chunk, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const selected: ReferenceChunk[] = [];
  let charSum = 0;
  for (const item of scored) {
    if (selected.length >= maxChunks) break;
    if (charSum + item.chunk.text.length > maxChars && selected.length > 0) continue;
    selected.push(item.chunk);
    charSum += item.chunk.text.length;
  }
  return selected;
}

export function sanitizeCsvOrFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'document';
}
