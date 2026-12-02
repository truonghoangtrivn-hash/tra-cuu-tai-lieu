// ==========================================
// BỘ NÃO TÌM KIẾM THÔNG MINH (SEARCH ENGINE)
// ==========================================
import { 
  toVietnameseLowerNFC, removeAccents, hasVietnameseDiacritics, 
  escapeHtml, escapeRegExp, PROXIMITY_CLOSE_WORDS 
} from "./config.js";

// 1. Nhận diện số linh hoạt & kiểm soát ranh giới từ chặt chẽ
export function tokenToFlexiblePattern(tk) {
  if (/^\d{1,3}([.,]\d{3})+$/.test(tk)) {
    const rawDigits = tk.replace(/[.,]/g, '');
    const parts = []; let rem = rawDigits;
    while (rem.length > 3) { parts.unshift(rem.slice(-3)); rem = rem.slice(0, -3); }
    parts.unshift(rem);
    return parts.join('[.,]?');
  }
  if (/^\d+$/.test(tk)) {
    return escapeRegExp(tk);
  }
  return escapeRegExp(tk);
}

// 2. Sinh các hoán vị (đảo từ) cho cụm từ khóa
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
      [arr[2], arr[3], arr[0], arr[1]], // ví dụ: "hành khách ưu tiên" <-> "ưu tiên hành khách"
      [arr[0], arr[1], arr[3], arr[2]],
      [arr[3], arr[0], arr[1], arr[2]]
    ];
  }
  const mid = Math.floor(arr.length / 2);
  return [arr, [...arr.slice(mid), ...arr.slice(0, mid)]];
}

// 3. Nối các từ với độ giãn từ đệm (tối đa 1-2 từ đệm ở giữa)
export function buildPermutedSequencePattern(tokens, isExactOrder = false) {
  if (tokens.length === 0) return "";
  let result = tokenToFlexiblePattern(tokens[0]);
  for (let i = 1; i < tokens.length; i++) {
    const prev = tokens[i - 1], curr = tokens[i];
    if (isExactOrder) {
      const glue = (/[\p{L}]$/u.test(prev) && /^\d/.test(curr)) ? '\\s*' : '\\s+';
      result += glue + tokenToFlexiblePattern(curr);
    } else {
      // Cho phép chèn 1 đến 2 từ đệm ở giữa
      const glue = (/[\p{L}]$/u.test(prev) && /^\d/.test(curr)) 
        ? '(?:\\s*[\\p{L}\\p{N}.,-]+\\s*){0,2}\\s*' 
        : '(?:\\s+[\\p{L}\\p{N}.,-]+){0,2}\\s+';
      result += glue + tokenToFlexiblePattern(curr);
    }
  }
  return result;
}

// 4. Xây dựng biểu thức tìm kiếm đa nhánh (Chính xác + Đảo từ + Từ đệm)
export function buildPhraseMatcher(rawQuery) {
  const clean = (rawQuery || "").trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  const isAccented = hasVietnameseDiacritics(clean), nfcPhrase = toVietnameseLowerNFC(clean), asciiPhrase = removeAccents(clean);
  const nfcTokens = nfcPhrase.split(' ').filter(Boolean), asciiTokens = asciiPhrase.split(' ').filter(Boolean);
  if (nfcTokens.length === 0) return null;

  const nfcPerms = generatePermutations(nfcTokens);
  const asciiPerms = generatePermutations(asciiTokens);

  const buildRegexBranchList = (permsList, isExactBranch = false) => {
    return permsList.map(permTokens => {
      const firstTok = permTokens[0], lastTok = permTokens[permTokens.length - 1];
      let startB = /^\d/.test(firstTok) ? '(?<![\\p{L}\\p{N}])(?<!\\d\\.)' : (/^[\p{L}]/u.test(firstTok) ? '(?<![\\p{L}\\p{N}])' : '');
      let endB = /\d$/.test(lastTok) ? '(?![\\p{L}\\p{N}])(?!\\.\\d)' : (/[\p{L}]$/u.test(lastTok) ? '(?![\\p{L}\\p{N}])' : '');
      const seq = buildPermutedSequencePattern(permTokens, isExactBranch);
      return `${startB}${seq}${endB}`;
    });
  };

  const exactNfcPattern = buildRegexBranchList([nfcTokens], true)[0];
  const exactAsciiPattern = buildRegexBranchList([asciiTokens], true)[0];

  const allNfcPatterns = Array.from(new Set([exactNfcPattern, ...buildRegexBranchList(nfcPerms, false)]));
  const allAsciiPatterns = Array.from(new Set([exactAsciiPattern, ...buildRegexBranchList(asciiPerms, false)]));

  return {
    raw: clean, isAccented, targetPhrase: isAccented ? nfcPhrase : asciiPhrase, asciiPhrase,
    tokenCount: nfcTokens.length, exactNfcPattern, exactAsciiPattern,
    regex: new RegExp(`(?:${allNfcPatterns.join('|')})`, 'giu'),
    asciiRegex: new RegExp(`(?:${allAsciiPatterns.join('|')})`, 'giu')
  };
}

// 5. Phân tích nội dung ô tìm kiếm (Mặc định toàn bộ ô là 1 cụm chính xác)
export function parseSearchBoxQuery(rawQuery) {
  const clean = (rawQuery || "").trim();
  if (!clean) return { raw: "", terms: [] };
  const terms = [], seenKeys = new Set();
  const quotedRegex = /"([^"]+)"/g;
  let m, hasQuoted = false;
  while ((m = quotedRegex.exec(clean)) !== null) {
    hasQuoted = true;
    const piece = m[1].trim().replace(/\s+/g, ' ');
    if (!piece) continue;
    const key = `P:${toVietnameseLowerNFC(piece)}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const matcher = buildPhraseMatcher(piece);
    if (matcher) terms.push({ key, text: piece, isQuoted: true, matcher });
  }

  if (!hasQuoted) {
    const piece = clean.replace(/\s+/g, ' ');
    if (piece) {
      const key = `P:${toVietnameseLowerNFC(piece)}`;
      seenKeys.add(key);
      const matcher = buildPhraseMatcher(piece);
      if (matcher) terms.push({ key, text: piece, isQuoted: true, matcher });
    }
  }

  return { raw: clean, terms };
}

// 6. Tìm kiếm vị trí xuất hiện của cụm từ trong trang
export function findPhraseOccurrencesInPage(pageObj, matcher) {
  if (!matcher || !pageObj) return [];
  const sourceText = matcher.isAccented ? pageObj.nfcLowerText : pageObj.asciiLowerText;
  if (!sourceText) return [];
  const hits = [], rx = new RegExp(matcher.regex.source, 'giu');
  let m, safety = 0;
  while ((m = rx.exec(sourceText)) !== null) {
    if (++safety > 250) break;
    const matchStr = m[0], wordLen = matchStr.trim().split(/\s+/).length;
    if (wordLen <= matcher.tokenCount + 2) {
      const isExact = toVietnameseLowerNFC(matchStr.replace(/\s+/g, ' ')) === matcher.targetPhrase;
      hits.push({ pos: m.index, len: matchStr.length, end: m.index + matchStr.length, isExact, isFuzzyOcr: false });
    }
    if (rx.lastIndex === m.index) rx.lastIndex++;
  }
  return hits;
}

// 7. Tìm kiếm dự phòng cho bản Scan OCR mờ/không dấu
export function findFuzzyOcrFallbackOccurrencesInPage(pageObj, matcher) {
  if (!matcher || !matcher.isAccented || !pageObj) return [];
  const asciiText = pageObj.asciiLowerText, nfcText = pageObj.nfcLowerText;
  if (!asciiText || !nfcText) return [];
  const fuzzyHits = [], rx = new RegExp(matcher.asciiRegex.source, 'giu');
  let m, safety = 0;
  while ((m = rx.exec(asciiText)) !== null) {
    if (++safety > 200) break;
    const start = m.index, len = m[0].length, matchStr = m[0], wordLen = matchStr.trim().split(/\s+/).length;
    if (wordLen <= matcher.tokenCount + 2) {
      if (nfcText.substring(start, start + len) === asciiText.substring(start, start + len)) {
        const isExact = removeAccents(matchStr.replace(/\s+/g, ' ')) === matcher.asciiPhrase;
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
  if (termObj.matcher.isAccented) {
    const fuzzyHits = findFuzzyOcrFallbackOccurrencesInPage(pageObj, termObj.matcher);
    if (fuzzyHits.length > 0) return { hits: fuzzyHits, isFuzzy: true };
  }
  return { hits: [], isFuzzy: false };
}

// 8. Đếm khoảng cách từ và dấu câu giữa 2 vị trí
export function countWordsAndBreaksBetween(rawText, endA, startB) {
  if (startB <= endA) return { wordGap: 0, lineBreaks: 0, sentenceBreaks: 0 };
  const between = rawText.slice(endA, startB), trimmed = between.trim(), lineBreaks = (between.match(/\n/g) || []).length;
  if (!trimmed) return { wordGap: 0, lineBreaks, sentenceBreaks: 0 };
  const wordsBetween = trimmed.match(/[\p{L}\p{N}]+/gu);
  return { wordGap: wordsBetween ? wordsBetween.length : 0, lineBreaks, sentenceBreaks: (between.match(/[.!?;]+(?=\s|$)/g) || []).length };
}

// 9. Thuật toán tìm cụm từ kết hợp gần nhau nhất (Proximity Window)
export function findBestProximityCluster(rawText, termHitGroups) {
  const K = termHitGroups.length;
  if (K === 0) return null;
  for (let t = 0; t < K; t++) if (!termHitGroups[t] || termHitGroups[t].length === 0) return null;
  if (K === 1) {
    const h = termHitGroups[0][0];
    return { gapWords: 0, lineBreaks: 0, sentenceBreaks: 0, startChar: h.pos, endChar: h.end, closeCount: termHitGroups[0].length, repHits: [h], hasExact: Boolean(h.isExact) };
  }

  const events = [];
  for (let t = 0; t < K; t++) {
    const list = termHitGroups[t], limit = Math.min(list.length, 150);
    for (let i = 0; i < limit; i++) events.push({ pos: list[i].pos, end: list[i].end, termIdx: t, isExact: list[i].isExact });
  }
  events.sort((a, b) => a.pos - b.pos || a.end - b.end);

  const counts = new Int32Array(K);
  let covered = 0, left = 0, best = null, closeCount = 0, lastCloseWinEnd = -1;
  for (let right = 0; right < events.length; right++) {
    if (counts[events[right].termIdx] === 0) covered++;
    counts[events[right].termIdx]++;
    while (covered === K) {
      while (counts[events[left].termIdx] > 1) { counts[events[left].termIdx]--; left++; }
      const latestByTerm = new Array(K).fill(null);
      for (let idx = left; idx <= right; idx++) latestByTerm[events[idx].termIdx] = events[idx];
      const repHits = latestByTerm.filter(Boolean).sort((a, b) => a.pos - b.pos);
      let gapWords = 0, lineBreaks = 0, sentenceBreaks = 0, winStart = repHits[0].pos, winEnd = repHits[0].end;
      let winHasExact = repHits.every(h => h.isExact);
      for (let u = 0; u < repHits.length - 1; u++) {
        const a = repHits[u], b = repHits[u + 1];
        if (b.end > winEnd) winEnd = b.end;
        if (b.pos > a.end) {
          const info = countWordsAndBreaksBetween(rawText, a.end, b.pos);
          gapWords += info.wordGap; lineBreaks += info.lineBreaks; sentenceBreaks += info.sentenceBreaks;
        }
      }
      if (gapWords <= PROXIMITY_CLOSE_WORDS && winStart >= lastCloseWinEnd) { closeCount++; lastCloseWinEnd = winEnd; }
      const isBetter = !best || gapWords < best.gapWords ||
        (gapWords === best.gapWords && winHasExact && !best.hasExact) ||
        (gapWords === best.gapWords && sentenceBreaks < best.sentenceBreaks) ||
        (gapWords === best.gapWords && sentenceBreaks === best.sentenceBreaks && lineBreaks < best.lineBreaks) ||
        (gapWords === best.gapWords && sentenceBreaks === best.sentenceBreaks && lineBreaks === best.lineBreaks && (winEnd - winStart) < (best.endChar - best.startChar));
      if (isBetter) best = { gapWords, lineBreaks, sentenceBreaks, startChar: winStart, endChar: winEnd, repHits, hasExact: winHasExact };
      counts[events[left].termIdx]--;
      if (counts[events[left].termIdx] === 0) covered--;
      left++;
    }
  }
  return best ? { ...best, closeCount: Math.max(1, closeCount) } : null;
}

// 10. Tính điểm ưu tiên cho bài đăng & trang khớp
export function computeProximityPageScore({ cluster, totalTerms, box1Exact, box2Exact, bm25Secondary, isCrossPage }) {
  const gap = cluster ? cluster.gapWords : 999, isCloseMatch = (totalTerms <= 1) || (gap <= PROXIMITY_CLOSE_WORDS);
  let exactBonus = (box1Exact ? 350 : 0) + (box2Exact ? 350 : 0);
  let contextBonus = 0;
  if (totalTerms >= 2 && cluster) contextBonus = cluster.lineBreaks === 0 ? 260 : (cluster.sentenceBreaks === 0 ? 130 : 0);
  return {
    score: (isCloseMatch ? 10000 : 0) + (1000 / (1 + gap * 0.45)) + exactBonus + contextBonus + Math.min(180, (cluster ? (cluster.closeCount || 1) : 1) * 35) + (bm25Secondary * 2.0) - (isCrossPage ? 40 : 0),
    isCloseMatch
  };
}

// 11. Tô màu từ khóa trong văn bản thuần
export function highlightBothKeywordsInPlainText(rawText, kw1, kw2, allowFuzzyOcr = false) {
  if (!rawText) return "";
  const q1 = parseSearchBoxQuery(kw1), q2 = parseSearchBoxQuery(kw2);
  if (q1.terms.length === 0 && q2.terms.length === 0) return escapeHtml(rawText);

  const nfcText = toVietnameseLowerNFC(rawText), asciiText = removeAccents(rawText), rawMatches = [];
  const collectTermMatches = (termObj, cls) => {
    const matcher = termObj.matcher, rx = new RegExp(matcher.regex.source, 'giu'), searchTarget = matcher.isAccented ? nfcText : asciiText;
    let m, count = 0;
    while ((m = rx.exec(searchTarget)) !== null) {
      if (++count > 300) break;
      const matchStr = m[0], wordLen = matchStr.trim().split(/\s+/).length;
      if (wordLen <= matcher.tokenCount + 2) {
        const start = m.index, end = m.index + matchStr.length;
        const isExact = toVietnameseLowerNFC(matchStr.replace(/\s+/g, ' ')) === matcher.targetPhrase;
        if (start >= 0 && end <= rawText.length) rawMatches.push({ start, end, cls, priority: isExact ? 2 : 1, len: end - start });
      }
      if (rx.lastIndex === m.index) rx.lastIndex++;
    }
    if (count === 0 && allowFuzzyOcr && matcher.isAccented) {
      const rxAscii = new RegExp(matcher.asciiRegex.source, 'giu'); let fm;
      while ((fm = rxAscii.exec(asciiText)) !== null) {
        const s = fm.index, e = fm.index + fm[0].length;
        if (nfcText.substring(s, e) === asciiText.substring(s, e)) rawMatches.push({ start: s, end: e, cls: "mark-ocr-fuzzy", priority: 0, len: e - s });
        if (rxAscii.lastIndex === fm.index) rxAscii.lastIndex++;
      }
    }
  };

  q1.terms.forEach(t => collectTermMatches(t, "mark-kw1"));
  q2.terms.forEach(t => collectTermMatches(t, "mark-kw2"));
  if (rawMatches.length === 0) return escapeHtml(rawText);

  rawMatches.sort((a, b) => a.start - b.start || b.priority - a.priority || b.len - a.len);
  const nonOverlapping = []; let cursor = 0;
  for (const item of rawMatches) if (item.start >= cursor) { nonOverlapping.push(item); cursor = item.end; }

  const merged = [];
  for (const item of nonOverlapping) {
    const prev = merged[merged.length - 1];
    if (prev && prev.cls === item.cls && item.start - prev.end <= 3 && rawText.slice(prev.end, item.start).trim() === "") prev.end = item.end;
    else merged.push({ ...item });
  }
  let html = "", pos = 0;
  for (const item of merged) { html += escapeHtml(rawText.substring(pos, item.start)) + `<mark class="${item.cls}">${escapeHtml(rawText.substring(item.start, item.end))}</mark>`; pos = item.end; }
  return html + escapeHtml(rawText.substring(pos));
}

// 12. Tô màu các nút văn bản HTML trong bảng tính Excel / Word
export function highlightDomElementNodes(containerEl, kw1, kw2) {
  if (!containerEl) return 0;
  const walker = document.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, null, false), textNodes = [];
  let currentNode;
  while ((currentNode = walker.nextNode())) if (currentNode.nodeValue && currentNode.nodeValue.trim()) textNodes.push(currentNode);
  let totalHighlighted = 0;
  textNodes.forEach(node => {
    const highlightedHtml = highlightBothKeywordsInPlainText(node.nodeValue, kw1, kw2, true);
    if (highlightedHtml.includes("<mark")) {
      const span = document.createElement("span"); span.innerHTML = highlightedHtml;
      totalHighlighted += span.querySelectorAll("mark").length; node.parentNode.replaceChild(span, node);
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
