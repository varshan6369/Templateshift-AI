import type { EvidenceCard, TemplateDocument, TopicConfig } from '../types/workspace';
import { escapeXmlText } from './docxXml';

export interface FormattedReferenceEntry {
  number: number;
  cardId: string;
  text: string;
  doi?: string;
  pmid?: string;
  url?: string;
  verificationStatus?: EvidenceCard['verificationStatus'];
  authorYear: string;
}

export interface FormattedBibliography {
  heading: string;
  styleLabel: string;
  entries: FormattedReferenceEntry[];
  verifiedCount: number;
  totalCount: number;
}

export interface MissingCitationItem {
  citation: string;
  unitId: string;
  sectionId: string;
  sectionTitle: string;
  pageNumber: number;
}

export interface UncitedCardItem {
  cardId: string;
  authorYear: string;
  keyFact: string;
  verificationStatus?: EvidenceCard['verificationStatus'];
}

export interface CitationSyncReport {
  inTextCitationsFound: number;
  matchedCount: number;
  totalApprovedCards: number;
  verifiedApprovedCards: number;
  hasTemplateReferenceSection: boolean;
  missingInBibliography: MissingCitationItem[];
  uncitedCards: UncitedCardItem[];
}

function extractYear(text: string): string {
  const m = text.match(/\b(19|20)\d{2}[a-z]?\b/i);
  return m ? m[0] : '';
}

function extractPrimarySurname(authorYear: string): string {
  const clean = authorYear
    .replace(/\bet\s+al\.?/gi, '')
    .replace(/[,;&()]+/g, ' ')
    .replace(/\b(19|20)\d{2}[a-z]?\b/g, '')
    .trim();
  const firstWord = clean.split(/\s+/)[0] || '';
  return firstWord.replace(/[^A-Za-zÀ-ÿ'-]/g, '').toLowerCase();
}

function cleanCardReferenceLine(card: EvidenceCard, style: TopicConfig['citationStyle'], num: number): string {
  const base = (card.citationText || '').trim();
  const doiSuffix =
    card.doi && !base.toLowerCase().includes(card.doi.toLowerCase())
      ? ` https://doi.org/${card.doi.replace(/^https?:\/\/doi\.org\//i, '')}`
      : '';
  const pmidSuffix =
    card.pmid && !base.toLowerCase().includes(`pmid`) && (style === 'Vancouver' || style === 'Auto-match')
      ? ` PMID: ${card.pmid}.`
      : '';

  if (base) {
    const withDot = /[.?!]$/.test(base) ? base : `${base}.`;
    const body = `${withDot}${doiSuffix}${pmidSuffix}`.trim();
    if (style === 'IEEE' || style === 'Vancouver') {
      const strippedNum = body.replace(/^(\[\d+\]|\d+\.)\s*/, '');
      return style === 'IEEE' ? `[${num}] ${strippedNum}` : `${num}. ${strippedNum}`;
    }
    return body;
  }

  const fallback = `${card.authorYear || 'Author'}. ${card.keyFact}. ${card.journalOrSource || 'Source'}.`;
  const formatted = `${fallback}${doiSuffix}${pmidSuffix}`.trim();
  if (style === 'IEEE') return `[${num}] ${formatted}`;
  if (style === 'Vancouver') return `${num}. ${formatted}`;
  return formatted;
}

/**
 * Builds a clean, formatted bibliography from included Evidence Cards,
 * ordering alphabetically for APA/Harvard and sequentially (verified first) for Vancouver/IEEE.
 */
export function buildFormattedBibliography(
  evidenceCards: EvidenceCard[],
  citationStyle: TopicConfig['citationStyle'] = 'Auto-match'
): FormattedBibliography {
  const approved = evidenceCards.filter((c) => c.included);
  const isNumeric = citationStyle === 'Vancouver' || citationStyle === 'IEEE';

  const sorted = [...approved].sort((a, b) => {
    if (isNumeric) {
      const av = a.verificationStatus === 'pubmed_verified' || a.verificationStatus === 'crossref_verified' ? 0 : 1;
      const bv = b.verificationStatus === 'pubmed_verified' || b.verificationStatus === 'crossref_verified' ? 0 : 1;
      if (av !== bv) return av - bv;
      return 0;
    }
    return (a.authorYear || a.citationText || '').localeCompare(b.authorYear || b.citationText || '');
  });

  const entries: FormattedReferenceEntry[] = sorted.map((card, idx) => ({
    number: idx + 1,
    cardId: card.id,
    text: cleanCardReferenceLine(card, citationStyle, idx + 1),
    doi: card.doi,
    pmid: card.pmid,
    url: card.url,
    verificationStatus: card.verificationStatus,
    authorYear: card.authorYear,
  }));

  const verifiedCount = approved.filter(
    (c) =>
      c.verificationStatus === 'pubmed_verified' ||
      c.verificationStatus === 'crossref_verified'
  ).length;

  return {
    heading: 'References',
    styleLabel: citationStyle === 'Auto-match' ? 'APA / Standard' : citationStyle,
    entries,
    verifiedCount,
    totalCount: entries.length,
  };
}

/**
 * Escapes BibTeX special characters inside field values.
 */
function escapeBibtex(value: string): string {
  return value
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeBibKey(card: EvidenceCard, idx: number): string {
  const surname = extractPrimarySurname(card.authorYear) || 'ref';
  const year = extractYear(card.authorYear || card.citationText) || String(idx + 1);
  return `${surname}${year}_${idx + 1}`.replace(/[^a-z0-9_]/gi, '');
}

/**
 * Exports included Evidence Cards as BibTeX (.bib) for Zotero, Mendeley, Overleaf, and LaTeX.
 */
export function buildBibtexExport(evidenceCards: EvidenceCard[]): string {
  const approved = evidenceCards.filter((c) => c.included);
  if (approved.length === 0) return '';

  return approved
    .map((card, idx) => {
      const key = makeBibKey(card, idx);
      const year = extractYear(card.authorYear || card.citationText);
      const authorPart = card.authorYear
        .replace(/\(\s*\d{4}[a-z]?\s*\)/g, '')
        .replace(/,?\s*\b(19|20)\d{2}[a-z]?\b/g, '')
        .replace(/\bet\s+al\.?/gi, 'and others')
        .trim();
      const titleText = card.keyFact || card.citationText || 'Untitled Reference';
      const fields: string[] = [
        `  title = {${escapeBibtex(titleText)}}`,
        `  author = {${escapeBibtex(authorPart || 'Unknown')}}`,
      ];
      if (card.journalOrSource) fields.push(`  journal = {${escapeBibtex(card.journalOrSource)}}`);
      if (year) fields.push(`  year = {${year}}`);
      if (card.doi) fields.push(`  doi = {${card.doi.replace(/^https?:\/\/doi\.org\//i, '').trim()}}`);
      if (card.pmid) fields.push(`  note = {PMID: ${card.pmid.trim()}}`);
      if (card.url) fields.push(`  url = {${card.url.trim()}}`);
      return `@article{${key},\n${fields.join(',\n')}\n}`;
    })
    .join('\n\n') + '\n';
}

/**
 * Exports included Evidence Cards as RIS (.ris) for Zotero, Mendeley, and EndNote.
 */
export function buildRisExport(evidenceCards: EvidenceCard[]): string {
  const approved = evidenceCards.filter((c) => c.included);
  if (approved.length === 0) return '';

  return approved
    .map((card) => {
      const year = extractYear(card.authorYear || card.citationText);
      const authorClean = card.authorYear
        .replace(/\(\s*\d{4}[a-z]?\s*\)/g, '')
        .replace(/,?\s*\b(19|20)\d{2}[a-z]?\b/g, '')
        .trim();
      const lines: string[] = ['TY  - JOUR'];
      if (authorClean) lines.push(`AU  - ${authorClean}`);
      lines.push(`TI  - ${(card.keyFact || card.citationText || 'Untitled Reference').replace(/\s+/g, ' ').trim()}`);
      if (card.journalOrSource) lines.push(`JO  - ${card.journalOrSource.replace(/\s+/g, ' ').trim()}`);
      if (year) lines.push(`PY  - ${year}`);
      if (card.doi) lines.push(`DO  - ${card.doi.replace(/^https?:\/\/doi\.org\//i, '').trim()}`);
      if (card.pmid) lines.push(`AN  - PMID:${card.pmid.trim()}`);
      if (card.url) lines.push(`UR  - ${card.url.trim()}`);
      lines.push('ER  -');
      return lines.join('\n');
    })
    .join('\n\n') + '\n';
}

/**
 * Cross-checks in-text author-year and numeric citations in body units against
 * approved Evidence Cards and the template's References section (if present).
 */
export function auditCitationConsistency(
  template: TemplateDocument,
  rewrittenTexts: Record<string, string>,
  evidenceCards: EvidenceCard[]
): CitationSyncReport {
  const approved = evidenceCards.filter((c) => c.included);
  const sectionById = new Map(template.sections.map((s) => [s.id, s]));

  // Build searchable pool from the template's own References section (if any)
  const refSectionText = template.units
    .filter((u) => sectionById.get(u.sectionId)?.kind === 'references')
    .map((u) => (!u.locked && typeof rewrittenTexts[u.id] === 'string' ? rewrittenTexts[u.id] : u.text))
    .join('\n')
    .toLowerCase();

  const hasTemplateReferenceSection = refSectionText.trim().length > 0;

  // Build lookup records for approved cards
  const cardIndex = approved.map((c, idx) => ({
    card: c,
    number: idx + 1,
    surname: extractPrimarySurname(c.authorYear || c.citationText),
    year: extractYear(c.authorYear || c.citationText),
    cited: false,
  }));

  const missingInBibliography: MissingCitationItem[] = [];
  const seenMissing = new Set<string>();
  let inTextCitationsFound = 0;
  let matchedCount = 0;

  // Patterns:
  // 1. Parenthetical author-year: (Smith et al., 2024) or (Smith & Jones, 2023; Lee, 2021)
  const parenAuthorYearRe = /\(([^()]{3,120}?\b(?:19|20)\d{2}[a-z]?[^()]{0,16})\)/gi;
  // 2. Numeric bracket citations: [1], [1, 3], [2-4]
  const numericBracketRe = /\[(\d{1,3}(?:\s*[,;\-–]\s*\d{1,3})*)\]/g;

  const bodyUnits = template.units.filter((u) => {
    if (u.kind === 'header' || u.kind === 'footer') return false;
    const sec = sectionById.get(u.sectionId);
    if (sec?.kind === 'references' || sec?.kind === 'certificate_or_approval') return false;
    if (sec?.keepOriginalUnchanged || (sec?.sensitive && sec.sensitiveAction === 'keep_original')) {
      return false;
    }
    return true;
  });

  for (const unit of bodyUnits) {
    const text =
      !unit.locked && typeof rewrittenTexts[unit.id] === 'string'
        ? rewrittenTexts[unit.id]
        : unit.text;
    const sec = sectionById.get(unit.sectionId);
    const sectionTitle = sec?.title ?? 'Document';

    // Check author-year citations
    let m: RegExpExecArray | null;
    parenAuthorYearRe.lastIndex = 0;
    while ((m = parenAuthorYearRe.exec(text)) !== null) {
      const inner = m[1];
      // Split multiple semicolon-separated citations inside one parenthesis
      const parts = inner.split(';').map((p) => p.trim()).filter(Boolean);
      for (const part of parts) {
        const yearMatch = part.match(/\b((?:19|20)\d{2})[a-z]?\b/);
        if (!yearMatch) continue;
        // Require a capitalized author surname token (avoid dates like "(January 2025)" or "(n = 120, 2024)")
        const authorMatch = part.match(/^(?:see\s+|e\.g\.,?\s*|cf\.\s*)?([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'-]{1,})/);
        if (!authorMatch) continue;
        const candidateWord = authorMatch[1].toLowerCase();
        if (
          ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'figure', 'table', 'page', 'pages', 'chapter', 'section', 'version', 'phase', 'cohort', 'group', 'study', 'since', 'from', 'until'].includes(
            candidateWord
          )
        ) {
          continue;
        }
        const year = yearMatch[1];
        inTextCitationsFound += 1;

        const matchedCard = cardIndex.find(
          (ci) =>
            (ci.surname && ci.surname === candidateWord && (!ci.year || ci.year.startsWith(year))) ||
            (ci.card.citationText.toLowerCase().includes(candidateWord) &&
              ci.card.citationText.includes(year))
        );
        const matchedInTemplateRefs =
          hasTemplateReferenceSection &&
          refSectionText.includes(candidateWord) &&
          refSectionText.includes(year);

        if (matchedCard) {
          matchedCard.cited = true;
          matchedCount += 1;
        } else if (matchedInTemplateRefs) {
          matchedCount += 1;
        } else {
          const label = `(${part})`;
          const dedupKey = `${candidateWord}-${year}`;
          if (!seenMissing.has(dedupKey)) {
            seenMissing.add(dedupKey);
            missingInBibliography.push({
              citation: label,
              unitId: unit.id,
              sectionId: unit.sectionId,
              sectionTitle,
              pageNumber: unit.pageNumber,
            });
          }
        }
      }
    }

    // Check numeric bracket citations
    numericBracketRe.lastIndex = 0;
    while ((m = numericBracketRe.exec(text)) !== null) {
      const nums = m[1]
        .split(/[,;]+/)
        .flatMap((token) => {
          const range = token.trim().match(/^(\d+)\s*[\-–]\s*(\d+)$/);
          if (range) {
            const a = Number(range[1]);
            const b = Number(range[2]);
            if (b >= a && b - a <= 20) {
              return Array.from({ length: b - a + 1 }, (_, i) => a + i);
            }
          }
          const single = Number(token.trim());
          return Number.isFinite(single) && single > 0 ? [single] : [];
        });

      for (const num of nums) {
        inTextCitationsFound += 1;
        const matchedCard = cardIndex[num - 1];
        const matchedInTemplateRefs =
          hasTemplateReferenceSection &&
          new RegExp(`(?:^|\\n)\\s*(?:\\[${num}\\]|${num}\\.)\\s+`).test(refSectionText);

        if (matchedCard) {
          matchedCard.cited = true;
          matchedCount += 1;
        } else if (matchedInTemplateRefs) {
          matchedCount += 1;
        } else {
          const dedupKey = `num-${num}`;
          if (!seenMissing.has(dedupKey)) {
            seenMissing.add(dedupKey);
            missingInBibliography.push({
              citation: `[${num}]`,
              unitId: unit.id,
              sectionId: unit.sectionId,
              sectionTitle,
              pageNumber: unit.pageNumber,
            });
          }
        }
      }
    }
  }

  // Mark cards as cited if their surname + year appear inside any body unit narrative (e.g., "Smith (2024) noted...")
  const allBodyLower = bodyUnits
    .map((u) => (!u.locked && typeof rewrittenTexts[u.id] === 'string' ? rewrittenTexts[u.id] : u.text))
    .join('\n')
    .toLowerCase();

  for (const ci of cardIndex) {
    if (ci.cited) continue;
    if (ci.surname && ci.year && allBodyLower.includes(ci.surname) && allBodyLower.includes(ci.year.slice(0, 4))) {
      ci.cited = true;
    }
  }

  const uncitedCards: UncitedCardItem[] = cardIndex
    .filter((ci) => !ci.cited)
    .map((ci) => ({
      cardId: ci.card.id,
      authorYear: ci.card.authorYear || 'Unknown source',
      keyFact: ci.card.keyFact,
      verificationStatus: ci.card.verificationStatus,
    }));

  const verifiedApprovedCards = approved.filter(
    (c) =>
      c.verificationStatus === 'pubmed_verified' ||
      c.verificationStatus === 'crossref_verified'
  ).length;

  return {
    inTextCitationsFound,
    matchedCount,
    totalApprovedCards: approved.length,
    verifiedApprovedCards,
    hasTemplateReferenceSection,
    missingInBibliography,
    uncitedCards,
  };
}

/**
 * Inserts the formatted References appendix as valid WordprocessingML paragraphs
 * immediately before the final `<w:sectPr>` inside `word/document.xml`.
 */
export function appendBibliographyToWordXml(
  documentXml: string,
  bibliography: FormattedBibliography
): string {
  if (!bibliography.entries.length) return documentXml;

  const mkParagraph = (
    text: string,
    opts?: { bold?: boolean; italic?: boolean; sizeHalfPt?: number; spaceBefore?: number; spaceAfter?: number; hanging?: boolean }
  ) => {
    const rPr = [
      opts?.bold ? '<w:b/>' : '',
      opts?.italic ? '<w:i/>' : '',
      `<w:sz w:val="${opts?.sizeHalfPt ?? 22}"/>`,
    ].join('');
    const ind = opts?.hanging ? '<w:ind w:left="540" w:hanging="540"/>' : '';
    const pPr = `<w:pPr><w:spacing w:before="${opts?.spaceBefore ?? 60}" w:after="${opts?.spaceAfter ?? 80}"/>${ind}</w:pPr>`;
    return `<w:p>${pPr}<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r></w:p>`;
  };

  const blocks = [
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
    mkParagraph(`${bibliography.heading} (${bibliography.styleLabel})`, {
      bold: true,
      sizeHalfPt: 28,
      spaceBefore: 120,
      spaceAfter: 120,
    }),
    ...bibliography.entries.map((e) =>
      mkParagraph(e.text, { sizeHalfPt: 20, spaceBefore: 20, spaceAfter: 100, hanging: true })
    ),
  ];

  const payload = blocks.join('');
  const bodyCloseIdx = documentXml.lastIndexOf('</w:body>');
  if (bodyCloseIdx === -1) return documentXml;

  const tailSlice = documentXml.slice(0, bodyCloseIdx);
  const lastSectIdx = tailSlice.lastIndexOf('<w:sectPr');
  if (lastSectIdx !== -1 && !/<\/w:p\s*>/i.test(tailSlice.slice(lastSectIdx))) {
    return documentXml.slice(0, lastSectIdx) + payload + documentXml.slice(lastSectIdx);
  }
  return documentXml.slice(0, bodyCloseIdx) + payload + documentXml.slice(bodyCloseIdx);
}

export interface CitationRenumberResult {
  style: TopicConfig['citationStyle'];
  updatedRewrittenTexts: Record<string, string>;
  reorderedEvidenceCards: EvidenceCard[];
  unitsUpdated: number;
  citationsRenumbered: number;
}

function formatCompactRanges(nums: number[]): string {
  const uniqueSorted = Array.from(new Set(nums)).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return '';
  const ranges: string[] = [];
  let start = uniqueSorted[0];
  let end = uniqueSorted[0];

  for (let i = 1; i < uniqueSorted.length; i++) {
    if (uniqueSorted[i] === end + 1) {
      end = uniqueSorted[i];
    } else {
      ranges.push(end - start >= 2 ? `${start}–${end}` : end > start ? `${start}, ${end}` : `${start}`);
      start = uniqueSorted[i];
      end = uniqueSorted[i];
    }
  }
  ranges.push(end - start >= 2 ? `${start}–${end}` : end > start ? `${start}, ${end}` : `${start}`);
  return ranges.join(', ');
}

function formatShortAuthorYear(card: EvidenceCard): string {
  const raw = (card.authorYear || '').trim();
  if (raw) {
    // Normalize "(2024)" or "Smith et al 2024" into "Smith et al., 2024"
    const year = extractYear(raw || card.citationText);
    const authorOnly = raw
      .replace(/\(\s*\d{4}[a-z]?\s*\)/g, '')
      .replace(/,?\s*\b(19|20)\d{2}[a-z]?\b/g, '')
      .replace(/[,;.\s]+$/g, '')
      .trim();
    if (authorOnly && year) return `${authorOnly}, ${year}`;
    return raw;
  }
  const year = extractYear(card.citationText) || 'n.d.';
  const surname = extractPrimarySurname(card.citationText);
  return surname ? `${surname[0].toUpperCase()}${surname.slice(1)}, ${year}` : `Source, ${year}`;
}

/**
 * Consistently renumbers / normalizes in-text citations across all chapters of the
 * template and reorders approved Evidence Cards so the Bibliography stays 100% synced.
 *
 * - Vancouver / IEEE: assigns sequential numbers [1], [2], [1–3] strictly by first
 *   appearance across chapters (converting both existing [N] and matching author-year citations).
 * - APA / Harvard: converts numeric [N] brackets into standardized author-year citations,
 *   sorts multi-citation parenthetical groups alphabetically, and orders cards alphabetically.
 */
export function renumberCitationsAcrossChapters(
  template: TemplateDocument,
  rewrittenTexts: Record<string, string>,
  evidenceCards: EvidenceCard[],
  targetStyle: TopicConfig['citationStyle']
): CitationRenumberResult {
  const effectiveStyle: TopicConfig['citationStyle'] =
    targetStyle === 'Auto-match' ? 'APA' : targetStyle;
  const isNumeric = effectiveStyle === 'Vancouver' || effectiveStyle === 'IEEE';

  const approvedCards = evidenceCards.filter((c) => c.included);
  const unapprovedCards = evidenceCards.filter((c) => !c.included);

  if (approvedCards.length === 0) {
    return {
      style: effectiveStyle,
      updatedRewrittenTexts: { ...rewrittenTexts },
      reorderedEvidenceCards: [...evidenceCards],
      unitsUpdated: 0,
      citationsRenumbered: 0,
    };
  }

  const sectionById = new Map(template.sections.map((s) => [s.id, s]));
  const orderedSections = [...template.sections].sort((a, b) => a.pageStart - b.pageStart);
  const sectionRank = new Map(orderedSections.map((s, idx) => [s.id, idx]));

  const bodyUnits = template.units
    .filter((u) => {
      if (u.locked || u.kind === 'header' || u.kind === 'footer') return false;
      const sec = sectionById.get(u.sectionId);
      if (sec?.kind === 'references' || sec?.kind === 'certificate_or_approval') return false;
      if (sec?.keepOriginalUnchanged || (sec?.sensitive && sec.sensitiveAction === 'keep_original')) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const ra = sectionRank.get(a.sectionId) ?? 0;
      const rb = sectionRank.get(b.sectionId) ?? 0;
      if (ra !== rb) return ra - rb;
      return a.pageNumber - b.pageNumber;
    });

  const cardLookup = approvedCards.map((card, originalIdx) => ({
    card,
    originalNumber: originalIdx + 1,
    surname: extractPrimarySurname(card.authorYear || card.citationText),
    year: extractYear(card.authorYear || card.citationText),
    shortLabel: formatShortAuthorYear(card),
  }));

  const updatedRewrittenTexts: Record<string, string> = { ...rewrittenTexts };
  let unitsUpdated = 0;
  let citationsRenumbered = 0;

  if (isNumeric) {
    const firstAppearanceOrder: number[] = [];
    const cardIdxToNewNum = new Map<number, number>();

    const assignNumber = (cardIdx: number): number => {
      const existing = cardIdxToNewNum.get(cardIdx);
      if (existing) return existing;
      const nextNum = firstAppearanceOrder.length + 1;
      firstAppearanceOrder.push(cardIdx);
      cardIdxToNewNum.set(cardIdx, nextNum);
      return nextNum;
    };

    const parenAuthorYearRe = /\(([^()]{3,140}?\b(?:19|20)\d{2}[a-z]?[^()]{0,16})\)/gi;
    const numericBracketRe = /\[(\d{1,3}(?:\s*[,;\-–]\s*\d{1,3})*)\]/g;

    for (const unit of bodyUnits) {
      const current =
        typeof rewrittenTexts[unit.id] === 'string' ? rewrittenTexts[unit.id] : unit.text;
      let next = current;

      // 1. Replace existing [N] bracket citations referencing approved cards (by original index)
      next = next.replace(numericBracketRe, (fullMatch, inner: string) => {
        const nums = inner
          .split(/[,;]+/)
          .flatMap((token) => {
            const range = token.trim().match(/^(\d+)\s*[\-–]\s*(\d+)$/);
            if (range) {
              const a = Number(range[1]);
              const b = Number(range[2]);
              if (b >= a && b - a <= 25) {
                return Array.from({ length: b - a + 1 }, (_, i) => a + i);
              }
            }
            const single = Number(token.trim());
            return Number.isFinite(single) && single > 0 ? [single] : [];
          });

        if (nums.length === 0) return fullMatch;
        const allValid = nums.every((n) => n >= 1 && n <= cardLookup.length);
        if (!allValid) return fullMatch;

        const mapped = nums.map((n) => assignNumber(n - 1));
        citationsRenumbered += mapped.length;
        return `[${formatCompactRanges(mapped)}]`;
      });

      // 2. Convert matching parenthetical author-year citations into sequential numeric brackets
      next = next.replace(parenAuthorYearRe, (fullMatch, inner: string) => {
        const parts = inner.split(';').map((p) => p.trim()).filter(Boolean);
        const matchedNums: number[] = [];
        let allMatched = parts.length > 0;

        for (const part of parts) {
          const yearMatch = part.match(/\b((?:19|20)\d{2})[a-z]?\b/);
          const authorMatch = part.match(/^(?:see\s+|e\.g\.,?\s*|cf\.\s*)?([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'-]{1,})/);
          if (!yearMatch || !authorMatch) {
            allMatched = false;
            break;
          }
          const surname = authorMatch[1].toLowerCase();
          const year = yearMatch[1];
          const cardIdx = cardLookup.findIndex(
            (ci) =>
              (ci.surname && ci.surname === surname && (!ci.year || ci.year.startsWith(year))) ||
              (ci.card.citationText.toLowerCase().includes(surname) &&
                ci.card.citationText.includes(year))
          );
          if (cardIdx === -1) {
            allMatched = false;
            break;
          }
          matchedNums.push(assignNumber(cardIdx));
        }

        if (!allMatched || matchedNums.length === 0) return fullMatch;
        citationsRenumbered += matchedNums.length;
        return `[${formatCompactRanges(matchedNums)}]`;
      });

      if (next !== current) {
        updatedRewrittenTexts[unit.id] = next;
        unitsUpdated += 1;
      }
    }

    // Reorder approved cards strictly by first appearance; append any uncited cards afterward
    const seen = new Set(firstAppearanceOrder);
    const reorderedApproved: EvidenceCard[] = [
      ...firstAppearanceOrder.map((idx) => approvedCards[idx]),
      ...approvedCards.filter((_, idx) => !seen.has(idx)),
    ];

    return {
      style: effectiveStyle,
      updatedRewrittenTexts,
      reorderedEvidenceCards: [...reorderedApproved, ...unapprovedCards],
      unitsUpdated,
      citationsRenumbered,
    };
  }

  // Author-Year normalization (APA / Harvard)
  const numericBracketRe = /\[(\d{1,3}(?:\s*[,;\-–]\s*\d{1,3})*)\]/g;
  const parenAuthorYearRe = /\(([^()]{3,160}?\b(?:19|20)\d{2}[a-z]?[^()]{0,16})\)/gi;

  for (const unit of bodyUnits) {
    const current =
      typeof rewrittenTexts[unit.id] === 'string' ? rewrittenTexts[unit.id] : unit.text;
    let next = current;

    // 1. Convert [N] bracket references pointing to approved cards into (Author, Year)
    next = next.replace(numericBracketRe, (fullMatch, inner: string) => {
      const nums = inner
        .split(/[,;]+/)
        .flatMap((token) => {
          const range = token.trim().match(/^(\d+)\s*[\-–]\s*(\d+)$/);
          if (range) {
            const a = Number(range[1]);
            const b = Number(range[2]);
            if (b >= a && b - a <= 25) {
              return Array.from({ length: b - a + 1 }, (_, i) => a + i);
            }
          }
          const single = Number(token.trim());
          return Number.isFinite(single) && single > 0 ? [single] : [];
        });

      if (nums.length === 0 || !nums.every((n) => n >= 1 && n <= cardLookup.length)) {
        return fullMatch;
      }
      const labels = Array.from(new Set(nums.map((n) => cardLookup[n - 1].shortLabel))).sort((a, b) =>
        a.localeCompare(b)
      );
      citationsRenumbered += nums.length;
      return `(${labels.join('; ')})`;
    });

    // 2. Alphabetically sort multi-citation parenthetical groups: (Zhou, 2023; Adams, 2021) -> (Adams, 2021; Zhou, 2023)
    next = next.replace(parenAuthorYearRe, (fullMatch, inner: string) => {
      if (!inner.includes(';')) return fullMatch;
      const parts = inner.split(';').map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) return fullMatch;
      const allLookLikeCitations = parts.every(
        (p) => /\b(19|20)\d{2}[a-z]?\b/.test(p) && /^[A-ZÀ-Ÿ]/.test(p)
      );
      if (!allLookLikeCitations) return fullMatch;
      const sorted = [...parts].sort((a, b) => a.localeCompare(b));
      const rebuilt = `(${sorted.join('; ')})`;
      if (rebuilt !== fullMatch) citationsRenumbered += parts.length;
      return rebuilt;
    });

    if (next !== current) {
      updatedRewrittenTexts[unit.id] = next;
      unitsUpdated += 1;
    }
  }

  const reorderedApproved = [...approvedCards].sort((a, b) =>
    (a.authorYear || a.citationText || '').localeCompare(b.authorYear || b.citationText || '')
  );

  return {
    style: effectiveStyle,
    updatedRewrittenTexts,
    reorderedEvidenceCards: [...reorderedApproved, ...unapprovedCards],
    unitsUpdated,
    citationsRenumbered,
  };
}

