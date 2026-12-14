// ========================================================
// FILE: js/search-engine.js
// NÂNG CẤP ĐẶC TRỊ: HỖ TRỢ TÁCH ĐA TỪ KHÓA BẰNG DẤU PHẨY (,) (TỐI ĐA 5 TỪ KHÓA)
// 1. Tự động tách các từ khóa ngăn cách bởi dấu phẩy (vd: "15 tuổi, cha mẹ")
// 2. Từ khóa ô 1 mang màu Vàng, các từ khóa ô 2 (từ khóa 2, 3, 4, 5) mang màu Xanh dạ quang
// 3. Đo khoảng cách gom cụm gần nhau (Proximity) cho toàn bộ 3, 4, 5 từ khóa
// ========================================================

import { 
  toVietnameseLowerNFC, removeAccents, hasVietnameseDiacritics, 
  escapeHtml, escapeRegExp 
} from "./firebase-config.js";

import { state, getSynonymVariants } from "./state.js";

// Ngưỡng từ khóa nằm sát nhau trong cùng đoạn văn (20 từ)
export const STRICT_PROXIMITY_WORDS = 20;

// 1. Nhận diện số linh hoạt & kiểm soát ranh giới từ chặt chẽ
export function tokenToFlexiblePattern(tk) {
  if (/^\d{1,3}([.,]\d{3})+$/.test(tk)) {
    const rawDigits = tk.replace(/[.,]/g, '');
    const parts = []; 
    let rem = rawDigits;
    while (rem.length > 3) { 
      parts.unshift(rem.slice(-3)); 
      rem = rem.slice(0, -3); 
    }
    parts.unshift(rem);
    return parts.join('[.,]?');
  }
  if (/^\d+$/.test(tk)) {
    return escapeRegExp(tk);
  }
  return escapeRegExp(tk);
}

// 2. Sinh các hoán vị (đảo từ) cho cụm từ khóa khi tìm linh hoạt
export function generatePermutations(arr) {
  if (arr.length <= 1) return [arr];
  if (arr.length === 2) return [arr, [arr[1], arr[0]]];
  if (arr.length === 3) {
    return [
      [arr[0], arr[1], arr[2]], [arr[0], arr[2], arr[1]],
      [arr[1], arr[0], arr[2]], [arr[1], arr[2], arr[0]],
      [arr[2], arr[0], arr[1]], [arr[2], arr[1], arr[0]]
    ];
  }
  if (arr.length === 4) {
    return [
      arr,
      [arr[2], arr[3], arr[0], arr[1]],
      [arr[0], arr[1], arr[3], arr[2]],
      [arr[3], arr[0], arr[1], arr[2]]
    ];
  }
  const mid = Math.floor(arr.length / 2);
  return [arr, [...arr.slice(mid), ...arr.slice(0, mid)]];
}

// 3. Nối các từ
export function buildPermutedSequencePattern(tokens, isExactOrder = false) {
  if (tokens.length === 0) return "";
  let result = tokenToFlexiblePattern(tokens[0]);
  for (let i = 1; i < tokens.length; i++) {
    const prev = tokens[i - 1], curr = tokens[i];
    if (isExactOrder) {
      const glue = (/[\p{L}]$/u.test(prev) && /^\d/.test(curr)) ? '\\s*' : '\\s+';
      result += glue + tokenToFlexiblePattern(curr);
    } else {
      const glue = (/[\p{L}]$/u.test(prev) && /^\d/.test(curr)) 
        ? '(?:\\s*[\\p{L}\\p{N}.,-]+\\s*){0,2}\\s*' 
        : '(?:\\s+[\\p{L}\\p{N}.,-]+){0,2}\\s+';
      result += glue + tokenToFlexiblePattern(curr);
    }
  }
  return result;
}

// 4. Mở rộng cụm từ tìm kiếm bằng Từ điển đồng nghĩa
export function expandPhraseWithSynonyms(cleanPhrase) {
  const variantsSet = new Set([cleanPhrase]);

  const directVariants = getSynonymVariants(cleanPhrase);
  directVariants.forEach(v => variantsSet.add(v));

  if (directVariants.length <= 1) {
    const nfcClean = toVietnameseLowerNFC(cleanPhrase);
    const synonymsList = Array.isArray(state.customSynonyms) ? state.customSynonyms : [];
    for (const group of synonymsList) {
      const words = Array.isArray(group.words) ? group.words : [];
      for (const w of words) {
        const wNfc = toVietnameseLowerNFC(w.trim());
        if (!wNfc || wNfc.length < 2) continue;
        const rx = new RegExp(`(^|\\s)${escapeRegExp(wNfc)}($|\\s)`, 'iu');
        if (rx.test(nfcClean)) {
          words.slice(0, 6).forEach(repW => {
            const replaced = nfcClean.replace(new RegExp(`(^|\\s)${escapeRegExp(wNfc)}($|\\s)`, 'iu'), `$1${toVietnameseLowerNFC(repW.trim())}$2`).trim();
            if (replaced) variantsSet.add(replaced);
          });
          break;
        }
      }
      if (variantsSet.size >= 10) break;
    }
  }

  return Array.from(variantsSet);
}

// 5. Xây dựng bộ khớp cụm từ đa biến thể
export function buildPhraseMatcher(rawQuery, forceExactQuote = false) {
  let clean = (rawQuery || "").trim().replace(/\s+/g, ' ');
  if (!clean) return null;

  let isStrictExact = Boolean(forceExactQuote);
  if (/^"[^"]+"$/.test(clean) || /^“[^”]+”$/.test(clean)) {
    isStrictExact = true;
    clean = clean.slice(1, -1).trim();
  }
  if (!clean) return null;

  const synonymVariants = expandPhraseWithSynonyms(clean);
  const userTypedAccented = hasVietnameseDiacritics(clean);
  const anyVariantAccented = synonymVariants.some(v => hasVietnameseDiacritics(v));
  const isAccented = userTypedAccented || anyVariantAccented;

  const allNfcPatterns = [];
  const allAsciiPatterns = [];
  const exactNfcBranches = [];
  const exactAsciiBranches = [];
  const variantTargetPhrases = new Set();
  let maxTokenCount = 1;

  const buildRegexBranchList = (permsList, isExactBranch = false) => {
    return permsList.map(permTokens => {
      const firstTok = permTokens[0], lastTok = permTokens[permTokens.length - 1];
      let startB = /^\d/.test(firstTok) ? '(?<![\\p{L}\\p{N}])(?<!\\d\\.)' : (/^[\p{L}]/u.test(firstTok) ? '(?<![\\p{L}\\p{N}])' : '');
      let endB = /\d$/.test(lastTok) ? '(?![\\p{L}\\p{N}])(?!\\.\\d)' : (/[\p{L}]$/u.test(lastTok) ? '(?![\\p{L}\\p{N}])' : '');
      const seq = buildPermutedSequencePattern(permTokens, isExactBranch);
      return `${startB}${seq}${endB}`;
    });
  };

  synonymVariants.forEach((variantStr, vIdx) => {
    const vNfc = toVietnameseLowerNFC(variantStr.trim().replace(/\s+/g, ' '));
    const vAscii = removeAccents(variantStr.trim().replace(/\s+/g, ' '));
    const nfcTokens = vNfc.split(' ').filter(Boolean);
    const asciiTokens = vAscii.split(' ').filter(Boolean);
    if (nfcTokens.length === 0) return;

    if (nfcTokens.length > maxTokenCount) {
      maxTokenCount = nfcTokens.length;
    }

    variantTargetPhrases.add(vNfc);
    variantTargetPhrases.add(vAscii);

    const exactNfc = buildRegexBranchList([nfcTokens], true)[0];
    const exactAscii = buildRegexBranchList([asciiTokens], true)[0];
    exactNfcBranches.push(exactNfc);
    exactAsciiBranches.push(exactAscii);

    if (isStrictExact || vIdx > 0 || nfcTokens.length > 3) {
      allNfcPatterns.push(exactNfc);
      allAsciiPatterns.push(exactAscii);
    } else {
      const nfcPerms = generatePermutations(nfcTokens);
      const asciiPerms = generatePermutations(asciiTokens);
      allNfcPatterns.push(exactNfc, ...buildRegexBranchList(nfcPerms, false));
      allAsciiPatterns.push(exactAscii, ...buildRegexBranchList(asciiPerms, false));
    }

    if (!userTypedAccented) {
      allNfcPatterns.push(exactAscii);
    }
  });

  const uniqueNfcPatterns = Array.from(new Set(allNfcPatterns));
  const uniqueAsciiPatterns = Array.from(new Set(allAsciiPatterns));
  if (uniqueNfcPatterns.length === 0) return null;

  const primaryNfcPhrase = toVietnameseLowerNFC(clean);
  const primaryAsciiPhrase = removeAccents(clean);

  return {
    raw: clean,
    isAccented,
    isStrictExact,
    targetPhrase: isAccented ? primaryNfcPhrase : primaryAsciiPhrase,
    asciiPhrase: primaryAsciiPhrase,
    variantTargetPhrases,
    synonymVariants,
    tokenCount: maxTokenCount,
    maxTokenCount,
    exactNfcPattern: exactNfcBranches.join('|'),
    exactAsciiPattern: exactAsciiBranches.join('|'),
    regex: new RegExp(`(?:${uniqueNfcPatterns.join('|')})`, 'giu'),
    asciiRegex: new RegExp(`(?:${uniqueAsciiPatterns.join('|')})`, 'giu')
  };
}

// ============================================================================
// 6. PHÂN TÍCH Ô TÌM KIẾM: TỰ ĐỘNG BÓC TÁCH ĐA TỪ KHÓA BẰNG DẤU PHẨY (,)
// Hỗ trợ tối đa 5 từ khóa cùng lúc, giữ nguyên ngoặc kép "" cho từng cụm
// ============================================================================
export function parseSearchBoxQuery(rawQuery, maxTerms = 5) {
  const clean = (rawQuery || "").trim();
  if (!clean) return { raw: "", terms: [] };
  const terms = [], seenKeys = new Set();

  // 1. Tách các cụm nằm trong dấu ngoặc kép ""
  const quotedRegex = /["“]([^"”]+)["”]/g;
  let m;
  while ((m = quotedRegex.exec(clean)) !== null) {
    if (terms.length >= maxTerms) break;
    const piece = m[1].trim().replace(/\s+/g, ' ');
    if (!piece) continue;
    const key = `EXACT:${toVietnameseLowerNFC(piece)}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const matcher = buildPhraseMatcher(piece, true);
    if (matcher) terms.push({ key, text: piece, isQuoted: true, matcher });
  }

  // 2. Với các phần còn lại ngoài dấu ngoặc kép, bóc tách theo dấu phẩy (,) hoặc chấm phẩy (;)
  const remainingText = clean.replace(/["“][^"”]+["”]/g, ',').replace(/["“”]/g, ' ').trim();
  if (remainingText) {
    const rawPieces = remainingText.split(/[,;]+/).map(p => p.trim().replace(/\s+/g, ' ')).filter(Boolean);
    for (const piece of rawPieces) {
      if (terms.length >= maxTerms) break;
      const key = `FLEX:${toVietnameseLowerNFC(piece)}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const matcher = buildPhraseMatcher(piece, false);
      if (matcher) terms.push({ key, text: piece, isQuoted: false, matcher });
    }
  }

  return { raw: clean, terms: terms.slice(0, maxTerms) };
}

function isMatchExactWithAnySynonym(matchStr, matcher) {
  const cleanMatch = matchStr.replace(/\s+/g, ' ').trim();
  const nfcM = toVietnameseLowerNFC(cleanMatch);
  const asciiM = removeAccents(cleanMatch);
  if (matcher.variantTargetPhrases) {
    return matcher.variantTargetPhrases.has(nfcM) || matcher.variantTargetPhrases.has(asciiM);
  }
  return nfcM === matcher.targetPhrase || asciiM === matcher.asciiPhrase;
}

// 7. Tìm vị trí xuất hiện của cụm từ trong trang
export function findPhraseOccurrencesInPage(pageObj, matcher) {
  if (!matcher || !pageObj) return [];
  const sourceText = matcher.isAccented ? pageObj.nfcLowerText : pageObj.asciiLowerText;
  if (!sourceText) return [];
  const hits = [], rx = new RegExp(matcher.regex.source, 'giu');
  const maxAllowedWords = matcher.isStrictExact ? matcher.tokenCount : (matcher.tokenCount + 2);

  let m, safety = 0;
  while ((m = rx.exec(sourceText)) !== null) {
    if (++safety > 250) break;
    const matchStr = m[0], wordLen = matchStr.trim().split(/\s+/).length;
    if (wordLen <= maxAllowedWords) {
      const isExact = isMatchExactWithAnySynonym(matchStr, matcher);
      if (!matcher.isStrictExact || isExact) {
        hits.push({ pos: m.index, len: matchStr.length, end: m.index + matchStr.length, isExact, isFuzzyOcr: false });
      }
    }
    if (rx.lastIndex === m.index) rx.lastIndex++;
  }
  return hits;
}

// 8. Tìm kiếm dự phòng cho bản Scan OCR mờ/không dấu
export function findFuzzyOcrFallbackOccurrencesInPage(pageObj, matcher) {
  if (!matcher || !pageObj) return [];
  const asciiText = pageObj.asciiLowerText, nfcText = pageObj.nfcLowerText;
  if (!asciiText || !nfcText) return [];
  const fuzzyHits = [], rx = new RegExp(matcher.asciiRegex.source, 'giu');
  const maxAllowedWords = matcher.isStrictExact ? matcher.tokenCount : (matcher.tokenCount + 2);

  let m, safety = 0;
  while ((m = rx.exec(asciiText)) !== null) {
    if (++safety > 200) break;
    const start = m.index, len = m[0].length, matchStr = m[0], wordLen = matchStr.trim().split(/\s+/).length;
    if (wordLen <= maxAllowedWords) {
      const isExact = isMatchExactWithAnySynonym(matchStr, matcher);
      if (!matcher.isStrictExact || isExact) {
        fuzzyHits.push({ pos: start, len, end: start + len, isExact, isFuzzyOcr: true });
      }
    }
    if (rx.lastIndex === m.index) rx.lastIndex++;
  }
  return fuzzyHits;
}

export function findTermOccurrencesInPage(pageObj, termObj) {
  const exactHits = findPhraseOccurrencesInPage(pageObj, termObj.matcher);
  if (exactHits.length > 0) return { hits: exactHits, isFuzzy: false };
  const fuzzyHits = findFuzzyOcrFallbackOccurrencesInPage(pageObj, termObj.matcher);
  if (fuzzyHits.length > 0) return { hits: fuzzyHits, isFuzzy: true };
  return { hits: [], isFuzzy: false };
}

// 9. Đếm khoảng cách số từ, dấu xuống dòng và dấu chấm câu giữa các từ khóa
export function countWordsAndBreaksBetween(rawText, endA, startB) {
  if (startB <= endA) return { wordGap: 0, lineBreaks: 0, sentenceBreaks: 0 };
  const between = rawText.slice(endA, startB), trimmed = between.trim();
  const lineBreaks = (between.match(/\n/g) || []).length;
  if (!trimmed) return { wordGap: 0, lineBreaks, sentenceBreaks: 0 };
  const wordsBetween = trimmed.match(/[\p{L}\p{N}]+/gu);
  const sentenceBreaks = (between.match(/[.!?;]+(?=\s|$)/g) || []).length;
  return { 
    wordGap: wordsBetween ? wordsBetween.length : 0, 
    lineBreaks, 
    sentenceBreaks 
  };
}

// ============================================================================
// 10. THUẬT TOÁN TÌM CỤM GẦN NHAU CHO TOÀN BỘ K TỪ KHÓA (K = 1 ĐẾN 5)
// Tự động tìm khung cửa sổ hẹp nhất chứa đầy đủ tất cả các từ khóa
// ============================================================================
export function findBestProximityCluster(rawText, termHitGroups) {
  const K = termHitGroups.length;
  if (K === 0) return null;
  for (let t = 0; t < K; t++) if (!termHitGroups[t] || termHitGroups[t].length === 0) return null;
  if (K === 1) {
    const exactHit = termHitGroups[0].find(h => h.isExact) || termHitGroups[0][0];
    return { 
      gapWords: 0, lineBreaks: 0, sentenceBreaks: 0, 
      startChar: exactHit.pos, endChar: exactHit.end, 
      closeCount: termHitGroups[0].length, repHits: [exactHit], 
      hasExact: Boolean(exactHit.isExact) 
    };
  }

  const events = [];
  for (let t = 0; t < K; t++) {
    const list = termHitGroups[t], limit = Math.min(list.length, 150);
    for (let i = 0; i < limit; i++) {
      events.push({ pos: list[i].pos, end: list[i].end, termIdx: t, isExact: list[i].isExact });
    }
  }
  events.sort((a, b) => a.pos - b.pos || a.end - b.end);

  const counts = new Int32Array(K);
  let covered = 0, left = 0, best = null, closeCount = 0, lastCloseWinEnd = -1;

  for (let right = 0; right < events.length; right++) {
    if (counts[events[right].termIdx] === 0) covered++;
    counts[events[right].termIdx]++;

    while (covered === K) {
      while (counts[events[left].termIdx] > 1) { 
        counts[events[left].termIdx]--; 
        left++; 
      }
      const latestByTerm = new Array(K).fill(null);
      for (let idx = left; idx <= right; idx++) latestByTerm[events[idx].termIdx] = events[idx];
      const repHits = latestByTerm.filter(Boolean).sort((a, b) => a.pos - b.pos);

      let gapWords = 0, lineBreaks = 0, sentenceBreaks = 0;
      let winStart = repHits[0].pos, winEnd = repHits[0].end;
      let winHasExact = repHits.every(h => h.isExact);

      for (let u = 0; u < repHits.length - 1; u++) {
        const a = repHits[u], b = repHits[u + 1];
        if (b.end > winEnd) winEnd = b.end;
        if (b.pos > a.end) {
          const info = countWordsAndBreaksBetween(rawText, a.end, b.pos);
          gapWords += info.wordGap; 
          lineBreaks += info.lineBreaks; 
          sentenceBreaks += info.sentenceBreaks;
        }
      }

      const isClusterClose = (gapWords <= (STRICT_PROXIMITY_WORDS * (K - 1))) || (sentenceBreaks === 0 && gapWords <= (28 * (K - 1)));
      if (isClusterClose && winStart >= lastCloseWinEnd) { 
        closeCount++; 
        lastCloseWinEnd = winEnd; 
      }

      const isBetter = !best || 
        (sentenceBreaks === 0 && best.sentenceBreaks > 0 && gapWords <= 30) ||
        gapWords < best.gapWords ||
        (gapWords === best.gapWords && winHasExact && !best.hasExact) ||
        (gapWords === best.gapWords && sentenceBreaks < best.sentenceBreaks) ||
        (gapWords === best.gapWords && sentenceBreaks === best.sentenceBreaks && lineBreaks < best.lineBreaks) ||
        (gapWords === best.gapWords && sentenceBreaks === best.sentenceBreaks && lineBreaks === best.lineBreaks && (winEnd - winStart) < (best.endChar - best.startChar));

      if (isBetter) {
        best = { gapWords, lineBreaks, sentenceBreaks, startChar: winStart, endChar: winEnd, repHits, hasExact: winHasExact };
      }

      counts[events[left].termIdx]--;
      if (counts[events[left].termIdx] === 0) covered--;
      left++;
    }
  }
  return best ? { ...best, closeCount: Math.max(1, closeCount) } : null;
}

// 11. Tính điểm phân tầng
export function computeProximityPageScore({ cluster, totalTerms, box1Exact, box2Exact, bm25Secondary, isCrossPage }) {
  const gap = cluster ? cluster.gapWords : 999;
  const sBreaks = cluster ? cluster.sentenceBreaks : 99;
  const lBreaks = cluster ? cluster.lineBreaks : 99;

  const isCloseMatch = (totalTerms <= 1) || (gap <= (STRICT_PROXIMITY_WORDS * (totalTerms - 1))) || (sBreaks === 0 && gap <= (28 * (totalTerms - 1)));
  const baseTierScore = isCloseMatch ? 12000 : (isCrossPage ? 3500 : 4000);

  let exactBonus = (box1Exact ? 420 : 0) + (box2Exact ? 420 : 0);
  let contextBonus = 0;
  if (totalTerms >= 2 && cluster) {
    if (lBreaks === 0 && gap <= (14 * (totalTerms - 1))) contextBonus = 450;
    else if (sBreaks === 0) contextBonus = 320;
    else if (gap <= (22 * (totalTerms - 1))) contextBonus = 180;
  }

  return {
    score: baseTierScore + (1200 / (1 + gap * 0.35)) + exactBonus + contextBonus + Math.min(200, (cluster ? (cluster.closeCount || 1) : 1) * 40) + (bm25Secondary * 2.0) - (isCrossPage ? 25 : 0),
    isCloseMatch
  };
}

// ============================================================================
// 12. TÔ MÀU ĐA TỪ KHÓA TRONG VĂN BẢN
// Ô 1: mark-kw1 (Vàng) • Ô 2 (từ khóa 2, 3, 4, 5): mark-kw2 (Xanh dạ quang)
// ============================================================================
export function highlightBothKeywordsInPlainText(rawText, kw1, kw2, allowFuzzyOcr = false) {
  if (!rawText) return "";
  const q1 = parseSearchBoxQuery(kw1, 5);
  const q2 = parseSearchBoxQuery(kw2, 5);
  if (q1.terms.length === 0 && q2.terms.length === 0) return escapeHtml(rawText);

  const nfcText = toVietnameseLowerNFC(rawText), asciiText = removeAccents(rawText), rawMatches = [];
  const collectTermMatches = (termObj, cls) => {
    const matcher = termObj.matcher, rx = new RegExp(matcher.regex.source, 'giu');
    const searchTarget = matcher.isAccented ? nfcText : asciiText;
    const maxAllowedWords = matcher.isStrictExact ? matcher.tokenCount : (matcher.tokenCount + 2);
    let m, count = 0;

    while ((m = rx.exec(searchTarget)) !== null) {
      if (++count > 300) break;
      const matchStr = m[0], wordLen = matchStr.trim().split(/\s+/).length;
      if (wordLen <= maxAllowedWords) {
        const start = m.index, end = m.index + matchStr.length;
        const isExact = isMatchExactWithAnySynonym(matchStr, matcher);

        if ((!matcher.isStrictExact || isExact) && start >= 0 && end <= rawText.length) {
          rawMatches.push({ start, end, cls, priority: isExact ? 2 : 1, len: end - start });
        }
      }
      if (rx.lastIndex === m.index) rx.lastIndex++;
    }

    if (count === 0 && allowFuzzyOcr) {
      const rxAscii = new RegExp(matcher.asciiRegex.source, 'giu'); 
      let fm, fCount = 0;
      while ((fm = rxAscii.exec(asciiText)) !== null) {
        if (++fCount > 200) break;
        const s = fm.index, e = fm.index + fm[0].length;
        if (s >= 0 && e <= rawText.length) {
          rawMatches.push({ start: s, end: e, cls, priority: 0, len: e - s });
        }
        if (rxAscii.lastIndex === fm.index) rxAscii.lastIndex++;
      }
    }
  };

  // Từ khóa ở ô 1: màu Vàng (mark-kw1)
  q1.terms.forEach(t => collectTermMatches(t, "mark-kw1"));
  // Toàn bộ các từ khóa ở ô 2 (từ khóa 2, 3, 4, 5...): màu Xanh dạ quang (mark-kw2)
  q2.terms.forEach(t => collectTermMatches(t, "mark-kw2"));

  if (rawMatches.length === 0) return escapeHtml(rawText);

  rawMatches.sort((a, b) => a.start - b.start || b.priority - a.priority || b.len - a.len);
  const nonOverlapping = []; 
  let cursor = 0;
  for (const item of rawMatches) {
    if (item.start >= cursor) { 
      nonOverlapping.push(item); 
      cursor = item.end; 
    }
  }

  const merged = [];
  for (const item of nonOverlapping) {
    const prev = merged[merged.length - 1];
    if (prev && prev.cls === item.cls && item.start - prev.end <= 3 && rawText.slice(prev.end, item.start).trim() === "") {
      prev.end = item.end;
    } else {
      merged.push({ ...item });
    }
  }

  let html = "", pos = 0;
  for (const item of merged) { 
    html += escapeHtml(rawText.substring(pos, item.start)) + `<mark class="${item.cls}">${escapeHtml(rawText.substring(item.start, item.end))}</mark>`; 
    pos = item.end; 
  }
  return html + escapeHtml(rawText.substring(pos));
}

// 13. Tô màu các nút văn bản HTML trong bảng tính Excel / Word
export function highlightDomElementNodes(containerEl, kw1, kw2) {
  if (!containerEl) return 0;
  const walker = document.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, null, false), textNodes = [];
  let currentNode;
  while ((currentNode = walker.nextNode())) {
    if (currentNode.nodeValue && currentNode.nodeValue.trim()) textNodes.push(currentNode);
  }
  let totalHighlighted = 0;
  textNodes.forEach(node => {
    const highlightedHtml = highlightBothKeywordsInPlainText(node.nodeValue, kw1, kw2, true);
    if (highlightedHtml.includes("<mark")) {
      const span = document.createElement("span"); 
      span.innerHTML = highlightedHtml;
      totalHighlighted += span.querySelectorAll("mark").length; 
      node.parentNode.replaceChild(span, node);
    }
  });
  return totalHighlighted;
}

export function debounce(fn, delay = 140) { 
  let timer; 
  return (...args) => { 
    clearTimeout(timer); 
    timer = setTimeout(() => fn(...args), delay); 
  }; 
}
