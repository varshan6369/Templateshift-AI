export interface DiffToken {
  type: 'equal' | 'add' | 'remove';
  value: string;
}

/** Fast word-level LCS diff suitable for academic paragraphs */
export function computeWordDiff(original: string, rewritten: string): DiffToken[] {
  const a = original.split(/(\s+)/).filter((t) => t.length > 0);
  const b = rewritten.split(/(\s+)/).filter((t) => t.length > 0);

  // For very long paragraphs, fall back to prefix/middle/suffix diff to stay instantaneous
  if (a.length * b.length > 180_000) {
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    const tokens: DiffToken[] = [];
    if (prefix > 0) tokens.push({ type: 'equal', value: a.slice(0, prefix).join('') });
    if (prefix < a.length - suffix) {
      tokens.push({ type: 'remove', value: a.slice(prefix, a.length - suffix).join('') });
    }
    if (prefix < b.length - suffix) {
      tokens.push({ type: 'add', value: b.slice(prefix, b.length - suffix).join('') });
    }
    if (suffix > 0) tokens.push({ type: 'equal', value: a.slice(a.length - suffix).join('') });
    return tokens;
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const raw: DiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: 'equal', value: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: 'remove', value: a[i] });
      i += 1;
    } else {
      raw.push({ type: 'add', value: b[j] });
      j += 1;
    }
  }
  while (i < m) raw.push({ type: 'remove', value: a[i++] });
  while (j < n) raw.push({ type: 'add', value: b[j++] });

  // Coalesce adjacent tokens of the same type
  const merged: DiffToken[] = [];
  for (const tok of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === tok.type) {
      prev.value += tok.value;
    } else {
      merged.push({ ...tok });
    }
  }
  return merged;
}

export type AnnotatedDiffKind =
  | 'plain'
  | 'locked_entity'
  | 'ungrounded_number'
  | 'number'
  | 'unverified_citation'
  | 'citation';

export interface AnnotatedDiffSegment {
  kind: AnnotatedDiffKind;
  value: string;
}

export interface AnnotateDiffOptions {
  lockedEntities?: string[];
  ungroundedNumbers?: string[];
  groundedNumbers?: string[];
  unverifiedCitations?: string[];
  verifiedCitations?: string[];
}

/**
 * Splits a text span into non-overlapping annotated segments preserving the exact original text.
 * Priority order: unverified_citation > ungrounded_number > locked_entity > citation > number.
 */
export function annotateDiffText(
  text: string,
  options: AnnotateDiffOptions
): AnnotatedDiffSegment[] {
  if (!text) return [];

  interface Span {
    start: number;
    end: number;
    kind: AnnotatedDiffKind;
    priority: number;
  }

  const spans: Span[] = [];

  const addMatches = (terms: string[] | undefined, kind: AnnotatedDiffKind, priority: number, caseInsensitive: boolean) => {
    if (!terms || terms.length === 0) return;
    const hay = caseInsensitive ? text.toLowerCase() : text;
    for (const raw of terms) {
      const term = raw.trim();
      if (!term) continue;
      const needle = caseInsensitive ? term.toLowerCase() : term;
      let pos = 0;
      while ((pos = hay.indexOf(needle, pos)) !== -1) {
        spans.push({ start: pos, end: pos + needle.length, kind, priority });
        pos += Math.max(1, needle.length);
      }
    }
  };

  addMatches(options.unverifiedCitations, 'unverified_citation', 5, false);
  addMatches(options.ungroundedNumbers, 'ungrounded_number', 4, false);
  addMatches(options.lockedEntities, 'locked_entity', 3, true);
  addMatches(options.verifiedCitations, 'citation', 2, false);
  addMatches(options.groundedNumbers, 'number', 1, false);

  if (spans.length === 0) {
    return [{ kind: 'plain', value: text }];
  }

  // Sort by highest priority first, then earliest start, then longest span
  spans.sort((a, b) => b.priority - a.priority || a.start - b.start || (b.end - b.start) - (a.end - a.start));

  const accepted: Span[] = [];
  for (const cand of spans) {
    const overlaps = accepted.some((acc) => cand.start < acc.end && cand.end > acc.start);
    if (!overlaps) accepted.push(cand);
  }
  accepted.sort((a, b) => a.start - b.start);

  const segments: AnnotatedDiffSegment[] = [];
  let cursor = 0;
  for (const span of accepted) {
    if (span.start > cursor) {
      segments.push({ kind: 'plain', value: text.slice(cursor, span.start) });
    }
    segments.push({ kind: span.kind, value: text.slice(span.start, span.end) });
    cursor = span.end;
  }
  if (cursor < text.length) {
    segments.push({ kind: 'plain', value: text.slice(cursor) });
  }
  return segments;
}

