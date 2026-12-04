'use strict';

/**
 * Shared Smart Vehicle Search & Suggestion Engine (UMD: Node + Browser).
 * Provides Vietnamese accent folding, hyphen/space compaction, Ford Vietnam
 * shorthand/abbreviation expansion, multi-token matching, bounded fuzzy typo
 * fallback, relevance scoring, and XSS-safe match highlighting.
 */
(function (root) {
  const VI_FROM = 'áàảãạăắằẳẵặâấầẩẫậđéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵ';
  const VI_TO   = 'aaaaaaaaaaaaaaaaadeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyy';

  const PHRASE_ALIASES = Object.freeze([
    ['ban tai', 'ranger'],
    ['16 cho', 'transit'],
    ['7 cho', 'everest'],
    ['5 cho', 'territory'],
  ]);

  const TOKEN_ALIASES = Object.freeze({
    wt: ['wildtrak'],
    tit: ['titanium'],
    tita: ['titanium'],
    'tit+': ['titanium+'],
    'tita+': ['titanium+'],
    plat: ['platinum'],
    plt: ['platinum'],
    pla: ['platinum'],
    ev: ['everest'],
    eve: ['everest'],
    evr: ['everest'],
    rng: ['ranger'],
    ran: ['ranger'],
    rgr: ['ranger'],
    ter: ['territory'],
    terr: ['territory'],
    teri: ['territory'],
    exp: ['explorer'],
    expl: ['explorer'],
    trn: ['transit'],
    tran: ['transit'],
    rap: ['raptor'],
    rapt: ['raptor'],
    spt: ['sport'],
    spo: ['sport'],
    lim: ['limited'],
    ltd: ['limited'],
    trd: ['trend'],
    prem: ['premium'],
    pre: ['premium'],
    eco: ['ecoboost'],
    bt: ['bi-turbo', 'biturbo'],
    biturbo: ['bi-turbo', 'biturbo'],
    '4wd': ['4x4', '4wd'],
    '4x4': ['4wd', '4x4'],
    '2wd': ['4x2', '2wd'],
    '4x2': ['2wd', '4x2'],
  });

  function foldVietnamese(str) {
    return String(str == null ? '' : str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
  }

  function normalizeCompact(str) {
    return foldVietnamese(str).replace(/[^a-z0-9]+/g, '');
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function applyPhraseAliases(foldedQuery) {
    let out = String(foldedQuery || '').trim().replace(/\s+/g, ' ');
    for (const [phrase, target] of PHRASE_ALIASES) {
      const re = new RegExp(`(^|\\s)${escapeRegex(phrase)}(?=\\s|$)`, 'g');
      out = out.replace(re, `$1${target}`);
    }
    return out.trim();
  }

  function tokenizeQuery(rawQuery) {
    const folded = applyPhraseAliases(foldVietnamese(rawQuery));
    if (!folded) return [];
    const seen = new Set();
    const tokens = [];
    for (const tok of folded.split(/\s+/)) {
      if (!tok || seen.has(tok)) continue;
      seen.add(tok);
      tokens.push(tok);
      if (tokens.length >= 8) break;
    }
    return tokens;
  }

  function expandToken(token) {
    const t = foldVietnamese(token).trim();
    if (!t) return [];
    const out = [t];
    const compact = normalizeCompact(t);
    if (compact && compact !== t) out.push(compact);
    const aliases = TOKEN_ALIASES[t];
    if (Array.isArray(aliases)) {
      for (const a of aliases) {
        const fa = foldVietnamese(a);
        if (fa && !out.includes(fa)) out.push(fa);
        const ca = normalizeCompact(fa);
        if (ca && !out.includes(ca)) out.push(ca);
      }
    }
    return out;
  }

  function levenshteinBounded(a, b, maxDist) {
    const s = String(a || '');
    const t = String(b || '');
    const m = s.length;
    const n = t.length;
    if (Math.abs(m - n) > maxDist) return maxDist + 1;
    if (m === 0) return n <= maxDist ? n : maxDist + 1;
    if (n === 0) return m <= maxDist ? m : maxDist + 1;

    let prev = new Array(n + 1);
    let curr = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;

    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      let rowMin = curr[0];
      const sc = s.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const cost = sc === t.charCodeAt(j - 1) ? 0 : 1;
        const val = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + cost
        );
        curr[j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[n];
  }

  function extractFields(item, getFields) {
    const raw = typeof getFields === 'function' ? getFields(item) : item;
    if (raw == null) {
      return { primary: '', secondary: '', code: '', extra: '' };
    }
    if (typeof raw === 'string') {
      return { primary: raw, secondary: '', code: '', extra: '' };
    }
    return {
      primary: String(raw.primary == null ? '' : raw.primary),
      secondary: String(raw.secondary == null ? '' : raw.secondary),
      code: String(raw.code == null ? '' : raw.code),
      extra: String(raw.extra == null ? '' : raw.extra),
    };
  }

  function prepareCandidate(item, getFields, originalIndex) {
    const f = extractFields(item, getFields);
    const primaryFolded = foldVietnamese(f.primary).trim();
    const secondaryFolded = foldVietnamese(f.secondary).trim();
    const codeFolded = foldVietnamese(f.code).trim();
    const extraFolded = foldVietnamese(f.extra).trim();
    const combinedFolded = [primaryFolded, secondaryFolded, codeFolded, extraFolded]
      .filter(Boolean)
      .join(' ');
    const combinedCompact = normalizeCompact(combinedFolded);
    const words = combinedFolded.split(/[^a-z0-9+]+/).filter(Boolean);
    const alphaWords = Array.from(
      new Set(
        combinedFolded
          .split(/[^a-z0-9]+/)
          .filter(w => w.length >= 3 && /^[a-z]+$/.test(w))
      )
    );
    return {
      item,
      originalIndex,
      primaryFolded,
      secondaryFolded,
      codeFolded,
      combinedFolded,
      combinedCompact,
      words,
      alphaWords,
      primaryWords: primaryFolded.split(/[^a-z0-9+]+/).filter(Boolean),
      secondaryWords: secondaryFolded.split(/[^a-z0-9+]+/).filter(Boolean),
      codeWords: codeFolded.split(/[^a-z0-9+]+/).filter(Boolean),
    };
  }

  function matchTokenStrict(token, cand) {
    const expanded = expandToken(token);
    let bestScore = 0;
    let bestPos = Infinity;

    for (let i = 0; i < expanded.length; i++) {
      const term = expanded[i];
      const isDirect = i === 0;
      const termCompact = normalizeCompact(term);

      // Word prefix match in primary / secondary / code
      if (
        cand.codeWords.some(w => w.startsWith(term)) ||
        cand.primaryWords.some(w => w.startsWith(term)) ||
        cand.secondaryWords.some(w => w.startsWith(term))
      ) {
        const score = isDirect ? 130 : 95;
        if (score > bestScore) bestScore = score;
      } else if (!isDirect && cand.words.some(w => w === term || w.startsWith(term))) {
        if (95 > bestScore) bestScore = 95;
      }

      const pos = cand.combinedFolded.indexOf(term);
      if (pos !== -1) {
        if (pos < bestPos) bestPos = pos;
        const score = isDirect ? 50 : 75;
        if (score > bestScore) bestScore = score;
      } else if (termCompact && cand.combinedCompact.includes(termCompact)) {
        const score = 75;
        if (score > bestScore) bestScore = score;
      }
    }

    if (bestScore === 0) return null;
    return { score: bestScore, pos: bestPos };
  }

  function matchTokenFuzzy(token, cand) {
    const strict = matchTokenStrict(token, cand);
    if (strict) return strict;

    // Fuzzy typo matching only applies to pure alphabetic words of length >= 4
    if (token.length < 4 || !/^[a-z]+$/.test(token)) return null;
    const maxDist = token.length >= 6 ? 2 : 1;

    let bestDist = maxDist + 1;
    for (const word of cand.alphaWords) {
      if (Math.abs(word.length - token.length) > maxDist) continue;
      const dist = levenshteinBounded(token, word, maxDist);
      if (dist <= maxDist) {
        const ratio = dist / Math.max(token.length, word.length);
        if (ratio <= 0.34 && dist < bestDist) {
          bestDist = dist;
          if (bestDist === 1) break;
        }
      }
    }
    if (bestDist > maxDist) return null;
    return { score: bestDist === 1 ? 35 : 20, pos: 999 };
  }

  function scoreCandidateBase(cand, fullQueryFolded) {
    let base = 0;
    const compactFull = normalizeCompact(fullQueryFolded);
    if (cand.codeFolded && (cand.codeFolded === fullQueryFolded || (compactFull && normalizeCompact(cand.codeFolded) === compactFull))) {
      base += 1000;
    } else if (cand.primaryFolded === fullQueryFolded) {
      base += 1000;
    }
    if (cand.primaryFolded && cand.primaryFolded.startsWith(fullQueryFolded)) {
      base += 400;
    } else if (cand.primaryFolded && cand.primaryFolded.includes(fullQueryFolded)) {
      base += 220;
    }
    return base;
  }

  function rankSmartVehicleMatches(items, rawQuery, getFields) {
    const list = Array.isArray(items) ? items : [];
    const tokens = tokenizeQuery(rawQuery);
    if (tokens.length === 0) {
      return { items: list.slice(), isFuzzy: false };
    }

    const fullQueryFolded = applyPhraseAliases(foldVietnamese(rawQuery));
    const prepared = list.map((item, idx) => prepareCandidate(item, getFields, idx));

    const strictScored = [];
    for (const cand of prepared) {
      let ok = true;
      let tokenScore = 0;
      let firstPos = Infinity;
      for (const tok of tokens) {
        const res = matchTokenStrict(tok, cand);
        if (!res) {
          ok = false;
          break;
        }
        tokenScore += res.score;
        if (res.pos < firstPos) firstPos = res.pos;
      }
      if (!ok) continue;
      const base = scoreCandidateBase(cand, fullQueryFolded);
      const posPenalty = Number.isFinite(firstPos) ? Math.min(firstPos, 80) * 0.25 : 20;
      const lenPenalty = Math.min(cand.primaryFolded.length, 120) * 0.05;
      strictScored.push({
        item: cand.item,
        score: base + tokenScore - posPenalty - lenPenalty,
        originalIndex: cand.originalIndex,
      });
    }

    if (strictScored.length > 0) {
      strictScored.sort((a, b) => (b.score - a.score) || (a.originalIndex - b.originalIndex));
      return { items: strictScored.map(x => x.item), isFuzzy: false };
    }

    const fuzzyScored = [];
    for (const cand of prepared) {
      let ok = true;
      let tokenScore = 0;
      for (const tok of tokens) {
        const res = matchTokenFuzzy(tok, cand);
        if (!res) {
          ok = false;
          break;
        }
        tokenScore += res.score;
      }
      if (!ok) continue;
      const lenPenalty = Math.min(cand.primaryFolded.length, 120) * 0.05;
      fuzzyScored.push({
        item: cand.item,
        score: tokenScore - lenPenalty,
        originalIndex: cand.originalIndex,
      });
    }

    fuzzyScored.sort((a, b) => (b.score - a.score) || (a.originalIndex - b.originalIndex));
    return { items: fuzzyScored.map(x => x.item), isFuzzy: fuzzyScored.length > 0 };
  }

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function collectHighlightTerms(rawQuery) {
    const tokens = tokenizeQuery(rawQuery);
    const terms = new Set();
    for (const tok of tokens) {
      for (const exp of expandToken(tok)) {
        if (exp && exp.length >= 1) terms.add(exp);
      }
    }
    return Array.from(terms).sort((a, b) => b.length - a.length);
  }

  function highlightSmartMatch(text, rawQuery) {
    const str = String(text == null ? '' : text);
    if (!str) return '';
    const terms = collectHighlightTerms(rawQuery);
    if (terms.length === 0) return escapeHtml(str);

    // Map each folded character back to its original character index in `str`
    let foldedStr = '';
    const origIdxMap = [];
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      const f = foldVietnamese(ch);
      for (let k = 0; k < f.length; k++) {
        foldedStr += f[k];
        origIdxMap.push(i);
      }
    }

    const intervals = [];
    for (const term of terms) {
      let from = 0;
      while (from < foldedStr.length) {
        const idx = foldedStr.indexOf(term, from);
        if (idx === -1) break;
        const startOrig = origIdxMap[idx];
        const endOrig = origIdxMap[idx + term.length - 1] + 1;
        if (Number.isInteger(startOrig) && Number.isInteger(endOrig) && endOrig > startOrig) {
          intervals.push([startOrig, endOrig]);
        }
        from = idx + term.length;
      }
    }

    if (intervals.length === 0) return escapeHtml(str);

    intervals.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    const merged = [intervals[0]];
    for (let i = 1; i < intervals.length; i++) {
      const prev = merged[merged.length - 1];
      const curr = intervals[i];
      if (curr[0] <= prev[1]) {
        if (curr[1] > prev[1]) prev[1] = curr[1];
      } else {
        merged.push(curr);
      }
    }

    let html = '';
    let cursor = 0;
    for (const [start, end] of merged) {
      if (start > cursor) html += escapeHtml(str.slice(cursor, start));
      html += `<mark class="pmf-search-mark">${escapeHtml(str.slice(start, end))}</mark>`;
      cursor = end;
    }
    if (cursor < str.length) html += escapeHtml(str.slice(cursor));
    return html;
  }

  const api = {
    VI_FROM,
    VI_TO,
    PHRASE_ALIASES,
    TOKEN_ALIASES,
    foldVietnamese,
    normalizeCompact,
    tokenizeQuery,
    expandToken,
    levenshteinBounded,
    rankSmartVehicleMatches,
    escapeHtml,
    highlightSmartMatch,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.pmfSmartVehicleSearch = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
