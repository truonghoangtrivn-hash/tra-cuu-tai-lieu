// ========================================================
// FILE: js/search-engine.js
// BƯỚC C1: THUẬT TOÁN KHOẢNG CÁCH TỪ KHÓA & NGOẶC KÉP ""
// 1. Ưu tiên tuyệt đối (+12000 điểm): 2 từ khóa trong cùng câu hoặc cách nhau <= 20 từ (kể cả nối 2 trang liền kề)
// 2. Vẫn tính và xếp hạng tiếp theo (+4000 / +3500 điểm): 2 từ khóa nằm xa nhau nhưng trong CÙNG 1 TRANG hoặc 2 TRANG LIỀN KỀ
// 3. Loại bỏ hoàn toàn: 2 từ khóa nằm rời rạc cách xa nhau từ 3 trang trở lên
// 4. Đặt trong ngoặc kép "..." -> Khóa cứng 100% nguyên văn cụm từ
// ========================================================

import { 
  toVietnameseLowerNFC, removeAccents, hasVietnameseDiacritics, 
  escapeHtml, escapeRegExp 
} from "./firebase-config.js";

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

// 3. Nối các từ (Chế độ nguyên văn 100% vs Chế độ linh hoạt có từ đệm)
export function buildPermutedSequencePattern(tokens, isExactOrder = false) {
  if (tokens.length === 0) return "";
  let result = tokenToFlexiblePattern(tokens[0]);
  for (let i = 1; i < tokens.length; i++) {
    const prev = tokens[i - 1], curr = tokens[i];
    if (isExactOrder) {
      // Nguyên văn 100%: Không cho phép chèn bất kỳ từ lạ nào vào giữa
      const glue = (/[\p{L}]$/u.test(prev) && /^\d/.test(curr)) ? '\\s*' : '\\s+';
      result += glue + tokenToFlexiblePattern(curr);
    } else {
      // Linh hoạt: Cho phép tối đa 1-2 từ đệm ở giữa
      const glue = (/[\p{L}]$/u.test(prev) && /^\d/.test(curr)) 
        ? '(?:\\s*[\\p{L}\\p{N}.,-]+\\s*){0,2}\\s*' 
        : '(?:\\s+[\\p{L}\\p{N}.,-]+){0,2}\\s+';
      result += glue + tokenToFlexiblePattern(curr);
    }
  }
  return result;
}

// 4. Xây dựng bộ khớp cụm từ (Hỗ trợ khóa cứng khi có dấu ngoặc kép "")
export function buildPhraseMatcher(rawQuery, forceExactQuote = false) {
  let clean = (rawQuery || "").trim().replace(/\s+/g, ' ');
  if (!clean) return null;

  // Kiểm tra xem người dùng có bọc cụm từ trong dấu ngoặc kép "..." hay không
  let isStrictExact = Boolean(forceExactQuote);
  if (/^"[^"]+"$/.test(clean) || /^“[^”]+”$/.test(clean)) {
    isStrictExact = true;
    clean = clean.slice(1, -1).trim();
  }
  if (!clean) return null;

  const isAccented = hasVietnameseDiacritics(clean);
  const nfcPhrase = toVietnameseLowerNFC(clean);
  const asciiPhrase = removeAccents(clean);
  const nfcTokens = nfcPhrase.split(' ').filter(Boolean);
  const asciiTokens = asciiPhrase.split(' ').filter(Boolean);
  if (nfcTokens.length === 0) return null;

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

  let allNfcPatterns, allAsciiPatterns;
  if (isStrictExact) {
    // Khóa cứng 100% nguyên văn cụm từ trong ngoặc kép ""
    allNfcPatterns = [exactNfcPattern];
    allAsciiPatterns = [exactAsciiPattern];
  } else {
    // Tìm linh hoạt (Chính xác + Đảo từ + Từ đệm)
    const nfcPerms = generatePermutations(nfcTokens);
    const asciiPerms = generatePermutations(asciiTokens);
    allNfcPatterns = Array.from(new Set([exactNfcPattern, ...buildRegexBranchList(nfcPerms, false)]));
    allAsciiPatterns = Array.from(new Set([exactAsciiPattern, ...buildRegexBranchList(asciiPerms, false)]));
  }

  return {
    raw: clean,
    isAccented,
    isStrictExact,
    targetPhrase: isAccented ? nfcPhrase : asciiPhrase,
    asciiPhrase,
    tokenCount: nfcTokens.length,
    exactNfcPattern,
    exactAsciiPattern,
    regex: new RegExp(`(?:${allNfcPatterns.join('|')})`, 'giu'),
    asciiRegex: new RegExp(`(?:${allAsciiPatterns.join('|')})`, 'giu')
  };
}

// 5. Phân tích ô nhập từ khóa (Nhận diện chính xác cụm có ngoặc kép "" và không ngoặc kép)
export function parseSearchBoxQuery(rawQuery) {
  const clean = (rawQuery || "").trim();
  if (!clean) return { raw: "", terms: [] };
  const terms = [], seenKeys = new Set();

  // Bắt tất cả các cụm được đặt trong dấu ngoặc kép "..." hoặc “...”
  const quotedRegex = /["“]([^"”]+)["”]/g;
  let m;
  while ((m = quotedRegex.exec(clean)) !== null) {
    const piece = m[1].trim().replace(/\s+/g, ' ');
    if (!piece) continue;
    const key = `EXACT:${toVietnameseLowerNFC(piece)}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const matcher = buildPhraseMatcher(piece, true);
    if (matcher) terms.push({ key, text: piece, isQuoted: true, matcher });
  }

  // Nếu có phần văn bản nằm ngoài dấu ngoặc kép (hoặc người dùng không dùng ngoặc kép)
  const remainingUnquoted = clean.replace(/["“][^"”]+["”]/g, ' ').replace(/["“”]/g, ' ').trim().replace(/\s+/g, ' ');
  if (remainingUnquoted) {
    const key = `FLEX:${toVietnameseLowerNFC(remainingUnquoted)}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      const matcher = buildPhraseMatcher(remainingUnquoted, false);
      if (matcher) terms.push({ key, text: remainingUnquoted, isQuoted: false, matcher });
    }
  }

  return { raw: clean, terms };
}

// 6. Tìm vị trí xuất hiện của cụm từ trong trang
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
      const normalizedMatch = matcher.isAccented 
        ? toVietnameseLowerNFC(matchStr.replace(/\s+/g, ' '))
        : removeAccents(matchStr.replace(/\s+/g, ' '));
      const isExact = normalizedMatch === matcher.targetPhrase;

      if (!matcher.isStrictExact || isExact) {
        hits.push({ pos: m.index, len: matchStr.length, end: m.index + matchStr.length, isExact, isFuzzyOcr: false });
      }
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
  const maxAllowedWords = matcher.isStrictExact ? matcher.tokenCount : (matcher.tokenCount + 2);

  let m, safety = 0;
  while ((m = rx.exec(asciiText)) !== null) {
    if (++safety > 200) break;
    const start = m.index, len = m[0].length, matchStr = m[0], wordLen = matchStr.trim().split(/\s+/).length;
    if (wordLen <= maxAllowedWords) {
      if (nfcText.substring(start, start + len) === asciiText.substring(start, start + len)) {
        const isExact = removeAccents(matchStr.replace(/\s+/g, ' ')) === matcher.asciiPhrase;
        if (!matcher.isStrictExact || isExact) {
          fuzzyHits.push({ pos: start, len, end: start + len, isExact, isFuzzyOcr: true });
        }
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

// 8. Đếm khoảng cách số từ, dấu xuống dòng và dấu chấm câu giữa 2 từ khóa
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

// 9. Thuật toán tìm cặp từ khóa gần nhau nhất trong Cùng 1 Trang hoặc 2 Trang Liền Kề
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

      // Tính là kết hợp gần nếu cách nhau <= 20 từ HOẶC nằm trong cùng một câu (sentenceBreaks === 0 && gapWords <= 28)
      const isClusterClose = (gapWords <= STRICT_PROXIMITY_WORDS) || (sentenceBreaks === 0 && gapWords <= 28);
      if (isClusterClose && winStart >= lastCloseWinEnd) { 
        closeCount++; 
        lastCloseWinEnd = winEnd; 
      }

      const isBetter = !best || 
        (sentenceBreaks === 0 && best.sentenceBreaks > 0 && gapWords <= 25) ||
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

// 10. Tính điểm phân tầng:
// - Tầng 1 (+12000 điểm): Cách nhau <= 20 từ hoặc cùng một câu (trên cùng 1 trang hoặc nối 2 trang liền kề)
// - Tầng 2 (+4000 / +3500 điểm): Cách xa (> 20 từ) nhưng vẫn nằm trong CÙNG 1 TRANG hoặc 2 TRANG LIỀN KỀ -> Vẫn tính!
export function computeProximityPageScore({ cluster, totalTerms, box1Exact, box2Exact, bm25Secondary, isCrossPage }) {
  const gap = cluster ? cluster.gapWords : 999;
  const sBreaks = cluster ? cluster.sentenceBreaks : 99;
  const lBreaks = cluster ? cluster.lineBreaks : 99;

  // Khóa chuẩn "Gần nhau": <= 20 từ hoặc nằm trong cùng 1 câu văn
  const isCloseMatch = (totalTerms <= 1) || (gap <= STRICT_PROXIMITY_WORDS) || (sBreaks === 0 && gap <= 28);

  // Điểm nền: Ưu tiên tuyệt đối kết quả gần (+12000), nhưng vẫn giữ lại kết quả xa cùng trang (+4000) và 2 trang liền kề (+3500)
  const baseTierScore = isCloseMatch ? 12000 : (isCrossPage ? 3500 : 4000);

  let exactBonus = (box1Exact ? 420 : 0) + (box2Exact ? 420 : 0);
  let contextBonus = 0;
  if (totalTerms >= 2 && cluster) {
    if (lBreaks === 0 && gap <= 12) contextBonus = 450; // Cùng dòng sát nhau
    else if (sBreaks === 0) contextBonus = 320;         // Cùng một câu văn
    else if (gap <= 20) contextBonus = 180;             // Cùng đoạn văn ngắn (<= 20 từ)
  }

  return {
    score: baseTierScore + (1200 / (1 + gap * 0.35)) + exactBonus + contextBonus + Math.min(200, (cluster ? (cluster.closeCount || 1) : 1) * 40) + (bm25Secondary * 2.0) - (isCrossPage ? 25 : 0),
    isCloseMatch
  };
}

// 11. Tô màu từ khóa trong văn bản thuần (Tuân thủ chặt chẽ chế độ ngoặc kép "")
export function highlightBothKeywordsInPlainText(rawText, kw1, kw2, allowFuzzyOcr = false) {
  if (!rawText) return "";
  const q1 = parseSearchBoxQuery(kw1), q2 = parseSearchBoxQuery(kw2);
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
        const normalizedMatch = matcher.isAccented 
          ? toVietnameseLowerNFC(matchStr.replace(/\s+/g, ' '))
          : removeAccents(matchStr.replace(/\s+/g, ' '));
        const isExact = normalizedMatch === matcher.targetPhrase;

        if ((!matcher.isStrictExact || isExact) && start >= 0 && end <= rawText.length) {
          rawMatches.push({ start, end, cls, priority: isExact ? 2 : 1, len: end - start });
        }
      }
      if (rx.lastIndex === m.index) rx.lastIndex++;
    }

    if (count === 0 && allowFuzzyOcr && matcher.isAccented) {
      const rxAscii = new RegExp(matcher.asciiRegex.source, 'giu'); 
      let fm;
      while ((fm = rxAscii.exec(asciiText)) !== null) {
        const s = fm.index, e = fm.index + fm[0].length;
        if (nfcText.substring(s, e) === asciiText.substring(s, e)) {
          rawMatches.push({ start: s, end: e, cls: "mark-ocr-fuzzy", priority: 0, len: e - s });
        }
        if (rxAscii.lastIndex === fm.index) rxAscii.lastIndex++;
      }
    }
  };

  q1.terms.forEach(t => collectTermMatches(t, "mark-kw1"));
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

// 12. Tô màu các nút văn bản HTML trong bảng tính Excel / Word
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
