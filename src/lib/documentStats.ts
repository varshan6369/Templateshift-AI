import type { TemplateDocument } from '../types/workspace';
import { countWords } from './docxXml';

export const DEFAULT_READING_WPM = 200;

export interface DocumentSummaryStats {
  totalWords: number;
  originalWords: number;
  wordDelta: number;
  totalUnits: number;
  modifiedUnits: number;
  modifiedPercent: number;
  estimatedReadingMinutes: number;
  readingTimeLabel: string;
  wordsPerMinute: number;
}

export function formatReadingTime(totalWords: number, wordsPerMinute = DEFAULT_READING_WPM): string {
  if (totalWords <= 0) return '0 min';
  const safeWpm = wordsPerMinute > 0 ? wordsPerMinute : DEFAULT_READING_WPM;
  if (totalWords < Math.round(safeWpm / 2)) return '< 1 min';
  const mins = Math.max(1, Math.ceil(totalWords / safeWpm));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins === 0 ? `${hours} hr` : `${hours} hr ${remMins} min`;
}

export function computeDocumentSummary(
  template: Pick<TemplateDocument, 'units'>,
  rewrittenTexts: Record<string, string>,
  wordsPerMinute = DEFAULT_READING_WPM
): DocumentSummaryStats {
  const safeWpm = wordsPerMinute > 0 ? wordsPerMinute : DEFAULT_READING_WPM;
  let totalWords = 0;
  let originalWords = 0;
  let modifiedUnits = 0;

  for (const unit of template.units) {
    const orig = unit.text;
    const hasRewrite = !unit.locked && typeof rewrittenTexts[unit.id] === 'string';
    const effective = hasRewrite ? rewrittenTexts[unit.id] : orig;

    originalWords += countWords(orig);
    totalWords += countWords(effective);

    if (hasRewrite && rewrittenTexts[unit.id] !== orig) {
      modifiedUnits += 1;
    }
  }

  const totalUnits = template.units.length;
  const modifiedPercent = totalUnits > 0 ? Math.round((modifiedUnits / totalUnits) * 100) : 0;
  const estimatedReadingMinutes = totalWords <= 0 ? 0 : Math.max(1, Math.ceil(totalWords / safeWpm));

  return {
    totalWords,
    originalWords,
    wordDelta: totalWords - originalWords,
    totalUnits,
    modifiedUnits,
    modifiedPercent,
    estimatedReadingMinutes,
    readingTimeLabel: formatReadingTime(totalWords, safeWpm),
    wordsPerMinute: safeWpm,
  };
}
