import type { ExternalSimilarityReport, SimilarityReportProvider } from '../types/workspace';

export function classifySimilarityThreshold(percent: number): 'low' | 'moderate' | 'high' {
  if (percent >= 25) return 'high';
  if (percent >= 15) return 'moderate';
  return 'low';
}

function clampPercent(raw: number): number | undefined {
  if (!Number.isFinite(raw)) return undefined;
  return Math.round(Math.min(100, Math.max(0, raw)) * 10) / 10;
}

function extractFirstNumber(text: string, patterns: RegExp[]): number | undefined {
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const val = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(val)) return val;
    }
  }
  return undefined;
}

function normalizeIsoDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const iso = raw.match(/\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return undefined;
}

/**
 * Extracts headline summary fields from an uploaded Turnitin or Copyleaks
 * similarity report (.pdf/.docx/.txt text). Returns null if no similarity
 * percentage can be detected so the user can enter values manually instead.
 */
export function parseExternalSimilarityReportText(
  rawText: string,
  fileName?: string
): ExternalSimilarityReport | null {
  const text = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const combinedHint = `${fileName ?? ''} ${text}`.toLowerCase();
  const provider: SimilarityReportProvider =
    combinedHint.includes('copyleaks') || combinedHint.includes('identical') && combinedHint.includes('minor changes')
      ? 'copyleaks'
      : 'turnitin';

  const overallRaw = extractFirstNumber(text, [
    /\bsimilarity\s+index\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
    /(\d{1,3}(?:\.\d+)?)\s*%\s*\bsimilarity\s+index\b/i,
    /\boverall\s+similarity\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
    /(\d{1,3}(?:\.\d+)?)\s*%\s*\boverall\s+similarity\b/i,
    /\bsimilarity\s+score\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
    /\btotal\s+similarity\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
    /\bplagiarism\s+score\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
  ]);

  // Copyleaks reports sometimes break down into Identical + Minor Changes + Related Meaning
  let copyleaksSum: number | undefined;
  if (overallRaw === undefined && provider === 'copyleaks') {
    const identical = extractFirstNumber(text, [/\bidentical\b[\s:–—-]{0,10}(\d{1,3}(?:\.\d+)?)\s*%/i]) ?? 0;
    const minor = extractFirstNumber(text, [/\bminor\s+changes\b[\s:–—-]{0,10}(\d{1,3}(?:\.\d+)?)\s*%/i]) ?? 0;
    const paraphrased = extractFirstNumber(text, [/\b(?:related\s+meaning|paraphrased)\b[\s:–—-]{0,10}(\d{1,3}(?:\.\d+)?)\s*%/i]) ?? 0;
    if (identical > 0 || minor > 0 || paraphrased > 0) {
      copyleaksSum = identical + minor + paraphrased;
    }
  }

  const overallSimilarityPercent = clampPercent(overallRaw ?? copyleaksSum ?? Number.NaN);
  if (overallSimilarityPercent === undefined) return null;

  const internetPercent = clampPercent(
    extractFirstNumber(text, [
      /\binternet\s+sources?\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
      /(\d{1,3}(?:\.\d+)?)\s*%\s*\binternet\s+sources?\b/i,
    ]) ?? Number.NaN
  );

  const publicationsPercent = clampPercent(
    extractFirstNumber(text, [
      /\bpublications?\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
      /(\d{1,3}(?:\.\d+)?)\s*%\s*\bpublications?\b/i,
    ]) ?? Number.NaN
  );

  const studentPapersPercent = clampPercent(
    extractFirstNumber(text, [
      /\bstudent\s+papers?\b[\s:–—-]{0,12}(\d{1,3}(?:\.\d+)?)\s*%/i,
      /(\d{1,3}(?:\.\d+)?)\s*%\s*\bstudent\s+papers?\b/i,
    ]) ?? Number.NaN
  );

  const reportIdMatch = text.match(
    /\b(?:submission\s+id|report\s+id|paper\s+id|scan\s+id)\b[\s:#–—-]{0,10}([A-Za-z0-9:_-]{4,40})/i
  );
  const wordCountRaw = extractFirstNumber(text, [
    /\bword\s+count\b[\s:–—-]{0,10}([\d,]+)\b/i,
    /\b([\d,]{3,7})\s+words\b/i,
  ]);
  const dateMatch = text.match(
    /\b(?:submission\s+date|date\s+scanned|generated\s+on|date)\b[\s:–—-]{0,10}((?:19|20)\d{2}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+(?:19|20)\d{2}|[A-Za-z]{3,9}\s+\d{1,2},?\s+(?:19|20)\d{2})/i
  );

  const excludedQuotes = /\bexclude\s+quotes\b[\s:=]{0,6}\b(?:on|yes|enabled|true)\b/i.test(text);
  const excludedBibliography = /\bexclude\s+(?:bibliography|references)\b[\s:=]{0,6}\b(?:on|yes|enabled|true)\b/i.test(text);
  const excludedSmallMatches = /\bexclude\s+(?:matches|small\s+matches)\b[\s:=]{0,6}\b(?:on|yes|enabled|true|\d+)/i.test(text);

  return {
    provider,
    overallSimilarityPercent,
    internetPercent,
    publicationsPercent,
    studentPapersPercent,
    reportId: reportIdMatch?.[1]?.trim(),
    reportDate: normalizeIsoDate(dateMatch?.[1]),
    wordCount: wordCountRaw ? Math.round(wordCountRaw) : undefined,
    sourceFileName: fileName?.slice(0, 120),
    excludedQuotes: excludedQuotes || undefined,
    excludedBibliography: excludedBibliography || undefined,
    excludedSmallMatches: excludedSmallMatches || undefined,
    updatedAt: new Date().toISOString(),
  };
}
