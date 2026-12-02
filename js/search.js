// ========================================================
// FILE: js/search.js
// BƯỚC C2: HOÀN TẤT QUÉT 100% CÙNG TRANG & 2 TRANG LIỀN KỀ
// 1. Hạng 1 (Ưu tiên đầu bảng): 2 từ khóa cách nhau <= 20 từ hoặc cùng câu (trên 1 trang hoặc nối 2 trang liền kề)
// 2. Hạng 2 (Vẫn tính đầy đủ): 2 từ khóa nằm xa (> 20 từ) nhưng trong CÙNG 1 TRANG hoặc 2 TRANG LIỀN KỀ (Trang N & N+1)
// 3. Hiển thị nhãn rõ ràng: "Cùng đoạn (X từ)", "Cùng trang (cách X từ)", "2 trang liền kề (Trang N-N+1)"
// ========================================================

import { 
  auth, db, tagConfigDocRef, setDoc, BM25_K1, BM25_B, 
  safeGetLocal, safeSetLocal, toVietnameseLowerNFC, 
  removeAccents, escapeHtml 
} from "./firebase-config.js";

import { state, isAdmin, setSelectedTag, updateCustomTags } from "./state.js";
import { renderFolderTree, renderPostFilesBadgePills, getFileBadgeMini } from "./folder-tree.js";

import { 
  STRICT_PROXIMITY_WORDS, buildPhraseMatcher, parseSearchBoxQuery, 
  findTermOccurrencesInPage, findPhraseOccurrencesInPage, 
  findBestProximityCluster, computeProximityPageScore, 
  highlightBothKeywordsInPlainText, debounce 
} from "./search-engine.js";

// 1. Huy hiệu màu sắc cho từng loại Thẻ nghiệp vụ
export function getTagBadgeMini(tagName) {
  if (!tagName) return "";
  const t = tagName.toLowerCase();
  if (t.includes('khẩn') || t.includes('hỏa tốc')) {
    return `<span class="text-[10px] font-extrabold text-rose-700 bg-rose-50 border border-rose-300 px-2 py-0.5 rounded-full shrink-0 shadow-sm">🔴 ${escapeHtml(tagName)}</span>`;
  }
  if (t.includes('sop') || t.includes('quy trình')) {
    return `<span class="text-[10px] font-extrabold text-blue-700 bg-blue-50 border border-blue-300 px-2 py-0.5 rounded-full shrink-0 shadow-sm">🔵 ${escapeHtml(tagName)}</span>`;
  }
  if (t.includes('checklist') || t.includes('tra nhanh')) {
    return `<span class="text-[10px] font-extrabold text-amber-800 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-full shrink-0 shadow-sm">🟡 ${escapeHtml(tagName)}</span>`;
  }
  return `<span class="text-[10px] font-bold text-slate-700 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded-full shrink-0 shadow-sm">🏷️ ${escapeHtml(tagName)}</span>`;
}

// 2. Dựng hàng nút bấm Lọc thẻ 1 chạm (Tag Filter Pills)
export function renderTagFilterPills() {
  const container = document.getElementById('dynamicTagsList');
  const btnAll = document.getElementById('tagBtn-ALL');
  const btnCreateTagMain = document.getElementById('btnCreateTagMain');
  if (!container) return;

  if (btnCreateTagMain) {
    if (isAdmin()) btnCreateTagMain.classList.remove('hidden');
    else btnCreateTagMain.classList.add('hidden');
  }

  const isAll = state.currentSelectedTag === "ALL";
  if (btnAll) {
    btnAll.className = isAll 
      ? "tag-pill-btn active px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-extrabold bg-sky-600 text-white shadow-sm transition cursor-pointer"
      : "tag-pill-btn px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200 transition cursor-pointer";
  }

  container.innerHTML = state.customTags.map((tag, idx) => {
    const isSelected = state.currentSelectedTag === tag;
    const activeClass = isSelected 
      ? "bg-sky-600 text-white font-extrabold shadow-sm border border-sky-600" 
      : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-300 font-semibold";

    return `
      <div class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] sm:text-xs transition cursor-pointer ${activeClass}" onclick="window.selectTagFilter('${escapeHtml(tag)}')">
        <span>${escapeHtml(tag)}</span>
        ${isAdmin() ? `<button type="button" onclick="event.stopPropagation(); window.promptDeleteTag(${idx})" class="w-4 h-4 ml-0.5 flex items-center justify-center rounded-full hover:bg-black/20 text-[10px] font-bold leading-none cursor-pointer" title="Xóa thẻ">&times;</button>` : ''}
      </div>`;
  }).join('');
}

// 3. Chọn Thẻ lọc tra cứu 1 chạm
window.selectTagFilter = (tagName) => {
  setSelectedTag(tagName);
  renderTagFilterPills();
  performSearch();
};

// 4. Tạo & Xóa Thẻ nghiệp vụ (Đồng bộ Firebase)
window.promptCreateTag = async (fromUploadModal = false) => {
  if (!isAdmin()) return;
  const name = prompt("Nhập tên Thẻ nghiệp vụ mới (vd: Chỉ đạo khẩn, Quy trình SOP, Checklist...):");
  if (!name || !name.trim()) return;
  const cleanName = name.trim();

  if (!state.customTags.includes(cleanName)) {
    state.customTags.push(cleanName);
    updateCustomTags(state.customTags);
    try {
      await setDoc(tagConfigDocRef, { tags: state.customTags, updatedAt: Date.now() }, { merge: true });
    } catch (e) {
      console.error("Lỗi đồng bộ thẻ lên Firebase:", e);
    }
  }

  renderTagFilterPills();
  if (window.updateUploadTagDropdown) window.updateUploadTagDropdown(cleanName);
  if (fromUploadModal) {
    const sel = document.getElementById('docTagSelect');
    if (sel) sel.value = cleanName;
  }
};

window.promptDeleteTag = async (tagIdx) => {
  if (!isAdmin()) return;
  const tagName = state.customTags[tagIdx];
  if (!tagName) return;

  if (state.customTags.length <= 1) {
    alert("Cần giữ lại ít nhất 1 thẻ nghiệp vụ!");
    return;
  }

  if (!confirm(`Bạn có chắc muốn xóa thẻ "${tagName}"?`)) return;

  state.customTags.splice(tagIdx, 1);
  updateCustomTags(state.customTags);

  try {
    await setDoc(tagConfigDocRef, { tags: state.customTags, updatedAt: Date.now() }, { merge: true });
  } catch (e) {
    console.error("Lỗi xóa thẻ trên Firebase:", e);
  }

  if (state.currentSelectedTag === tagName) {
    setSelectedTag("ALL");
  }

  renderTagFilterPills();
  if (window.updateUploadTagDropdown) window.updateUploadTagDropdown();
  performSearch();
};

// 5. Quản lý Lịch sử tìm kiếm & Gợi ý tự động
export function renderSearchHistoryDatalists() {
  try {
    const h1 = JSON.parse(safeGetLocal('search_history_kw1') || '[]');
    const h2 = JSON.parse(safeGetLocal('search_history_kw2') || '[]');
    const dl1 = document.getElementById('searchHistoryList1');
    const dl2 = document.getElementById('searchHistoryList2');
    if (dl1) dl1.innerHTML = h1.map(val => `<option value="${escapeHtml(val)}"></option>`).join('');
    if (dl2) dl2.innerHTML = h2.map(val => `<option value="${escapeHtml(val)}"></option>`).join('');
  } catch (e) {}
}

export function saveSearchTermToHistory(boxNum, term) {
  const clean = (term || "").trim();
  if (!clean || clean.length < 2) return;
  try {
    const key = `search_history_kw${boxNum}`;
    let list = JSON.parse(safeGetLocal(key) || '[]');
    list = [clean, ...list.filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 20);
    safeSetLocal(key, JSON.stringify(list));
    renderSearchHistoryDatalists();
  } catch (e) {}
}

window.clearSearchBox = (boxNum) => { 
  const searchInput1 = document.getElementById('searchInput1');
  const searchInput2 = document.getElementById('searchInput2');
  if (boxNum === 1 || boxNum === 0) if (searchInput1) searchInput1.value = ""; 
  if (boxNum === 2 || boxNum === 0) if (searchInput2) searchInput2.value = ""; 
  performSearch(); 
};

// 6. Định dạng nhãn khoảng cách rõ ràng (Phân biệt: Cùng đoạn <= 20 từ, Cùng trang, và 2 trang liền kề)
export function formatProximityBadgeLabel(bestMatch, totalTerms) {
  if (!bestMatch || !bestMatch.cluster) return `🎯 Trang 1`;
  const c = bestMatch.cluster;
  const exactTag = c.hasExact ? "★ Chính xác" : "✨ Linh động";
  const pageObj = bestMatch.pageObj;
  const shortLoc = pageObj?.sheetName 
    ? `Sheet: ${pageObj.sheetName}` 
    : (pageObj?.isNote ? `Ghi chú` : `Trang ${bestMatch.pageNum || 1}`);

  if (totalTerms <= 1) return `${exactTag} • ${shortLoc}`;

  // Trường hợp vắt qua 2 trang liền kề (Trang N và Trang N+1)
  if (bestMatch.isCrossPage) {
    const pairLabel = `Trang ${bestMatch.pageNum}-${bestMatch.crossNextPage || (bestMatch.pageNum + 1)}`;
    return bestMatch.isCloseMatch 
      ? `🎯 Nối 2 trang (${c.gapWords} từ) • ${pairLabel}` 
      : `📍 2 trang liền kề (cách ${c.gapWords} từ) • ${pairLabel}`;
  }

  // Trường hợp nằm trong cùng 1 trang
  if (c.gapWords === 0 && c.lineBreaks === 0) return `${exactTag} • Liền câu • ${shortLoc}`;
  if (c.lineBreaks === 0 && c.gapWords <= STRICT_PROXIMITY_WORDS) return `${exactTag} • Cùng dòng (${c.gapWords} từ) • ${shortLoc}`;
  if (c.sentenceBreaks === 0 && c.gapWords <= 28) return `🎯 Cùng câu (${c.gapWords} từ) • ${shortLoc}`;
  return bestMatch.isCloseMatch 
    ? `🎯 Cùng đoạn (${c.gapWords} từ) • ${shortLoc}` 
    : `📍 Cùng trang (cách ${c.gapWords} từ) • ${shortLoc}`;
}

// 7. Tìm ranh giới dấu chấm câu để lấy trọn vẹn câu ngữ cảnh
function findSentenceBoundaries(text, startChar, endChar, maxLookback = 180, maxLookahead = 220) {
  let s = Math.max(0, startChar - maxLookback);
  if (s > 0) {
    const subBefore = text.slice(s, startChar);
    const matchBefore = [...subBefore.matchAll(/([.!?\n]+|\r\n)\s+/g)];
    if (matchBefore.length > 0) {
      const lastDelim = matchBefore[matchBefore.length - 1];
      s = s + lastDelim.index + lastDelim[0].length;
    } else {
      const sp = text.indexOf(' ', s);
      if (sp !== -1 && sp < startChar) s = sp + 1;
    }
  }

  let e = Math.min(text.length, endChar + maxLookahead);
  if (e < text.length) {
    const subAfter = text.slice(endChar, e);
    const matchAfter = subAfter.match(/([.!?\n]|\r\n)(\s+|$)/);
    if (matchAfter) {
      e = endChar + matchAfter.index + 1;
    } else {
      const sp = text.lastIndexOf(' ', e);
      if (sp > endChar) e = sp;
    }
  }

  return { s, e };
}

// 8. Trích đoạn ngữ cảnh trọn câu (Smart Snippet)
export function buildProximitySnippetHtml(bestMatch, kw1, kw2) {
  const text = bestMatch?.snippetSourceText || "", c = bestMatch?.cluster;
  if (!text || !c) return "";
  let rawSnippet = "";

  if (c.endChar - c.startChar <= 320) {
    const { s, e } = findSentenceBoundaries(text, c.startChar, c.endChar, 180, 240);
    rawSnippet = (s > 0 ? "... " : "") + text.slice(s, e).replace(/\s+/g, ' ').trim() + (e < text.length ? " ..." : "");
  } else {
    const fh = c.repHits[0], lh = c.repHits[c.repHits.length - 1];
    const b1 = findSentenceBoundaries(text, fh.pos, fh.end, 120, 150);
    const b2 = findSentenceBoundaries(text, lh.pos, lh.end, 120, 150);
    const seg1 = (b1.s > 0 ? "... " : "") + text.slice(b1.s, b1.e).replace(/\s+/g, ' ').trim();
    const seg2 = text.slice(b2.s, b2.e).replace(/\s+/g, ' ').trim() + (b2.e < text.length ? " ..." : "");
    rawSnippet = `${seg1} ... ${seg2}`;
  }

  return highlightBothKeywordsInPlainText(rawSnippet, kw1, kw2, true);
}

// 9. Thuật toán tra cứu 2 từ khóa: Quét 100% Cùng 1 trang & 2 trang liền kề (kể cả gần <= 20 từ và xa > 20 từ)
export function performSearch() {
  if (!auth.currentUser) return;
  const searchInput1 = document.getElementById('searchInput1');
  const searchInput2 = document.getElementById('searchInput2');
  const clearBtn1 = document.getElementById('clearBtn1');
  const clearBtn2 = document.getElementById('clearBtn2');
  const clearAllSearchBtn = document.getElementById('clearAllSearchBtn');
  const resultCount = document.getElementById('resultCount');
  const resultsList = document.getElementById('resultsList');
  if (!searchInput1 || !searchInput2) return;

  try {
    const kw1 = searchInput1.value.trim(), kw2 = searchInput2.value.trim();
    if (clearBtn1) clearBtn1.classList.toggle('hidden', !kw1);
    if (clearBtn2) clearBtn2.classList.toggle('hidden', !kw2);
    if (clearAllSearchBtn) clearAllSearchBtn.classList.toggle('hidden', !kw1 && !kw2);
    
    if (kw1) saveSearchTermToHistory(1, kw1);
    if (kw2) saveSearchTermToHistory(2, kw2);

    const q1 = parseSearchBoxQuery(kw1), q2 = parseSearchBoxQuery(kw2);
    state.currentSearchMatchedDocsMap.clear();

    const combinedTerms = [], seenTermKeys = new Set();
    q1.terms.forEach(t => { if (!seenTermKeys.has(t.key)) { seenTermKeys.add(t.key); combinedTerms.push({ ...t, boxNum: 1 }); } });
    q2.terms.forEach(t => { if (!seenTermKeys.has(t.key)) { seenTermKeys.add(t.key); combinedTerms.push({ ...t, boxNum: 2 }); } });
    const K = combinedTerms.length;

    if (K === 0) { 
      if (resultCount) resultCount.textContent = "Nhập từ khóa để tra cứu"; 
      if (resultsList) resultsList.innerHTML = ""; 
      renderFolderTree(); 
      return; 
    }

    const filteredDocs = state.allDocuments.filter(d => {
      const matchFolder = (state.currentSelectedFolder === "ALL" || (d.category || "Tài liệu chung") === state.currentSelectedFolder);
      const matchTag = (state.currentSelectedTag === "ALL" || (d.tag || "Thông báo nghiệp vụ") === state.currentSelectedTag);
      return matchFolder && matchTag;
    });

    const termDocFreqs = new Array(K).fill(0), docPageTermCache = new Map();

    filteredDocs.forEach(d => {
      const pCache = (d.indexedPages || []).map(p => combinedTerms.map((tObj, tIdx) => { 
        const res = findTermOccurrencesInPage(p, tObj); 
        if (res.hits.length > 0 && !res.isFuzzy) termDocFreqs[tIdx]++; 
        return res; 
      }));
      docPageTermCache.set(d.id, pCache);
    });

    const termIdfs = termDocFreqs.map(df => Math.max(0.1, Math.log(1 + (state.totalPagesGlobal - df + 0.5) / (df + 0.5))));
    const exactCloseItems = [], exactDistantItems = [], fuzzyOcrMatchedItems = [];

    filteredDocs.forEach(d => {
      const pages = d.indexedPages || [], pCache = docPageTermCache.get(d.id) || [], exactMatches = [], fuzzyMatches = [];

      // 9.1. Quét trên CÙNG 1 TRANG (Tính cả gần <= 20 từ và xa > 20 từ trên trang đó)
      for (let i = 0; i < pages.length; i++) {
        const pObj = pages[i], perTerm = pCache[i];
        let allPresent = true, anyFuzzy = false, bm25Secondary = 0; 
        const hitGroups = [], docLen = pObj.length || 1;

        for (let t = 0; t < K; t++) {
          const r = perTerm[t]; 
          if (r.hits.length === 0) { allPresent = false; break; }
          if (r.isFuzzy) anyFuzzy = true; 
          hitGroups.push(r.hits);
          const tf = r.hits.length;
          bm25Secondary += termIdfs[t] * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (docLen / state.avgPageLengthGlobal))));
        }

        if (allPresent) {
          const cluster = findBestProximityCluster(pObj.rawText, hitGroups);
          if (cluster) {
            const box1Exact = q1.terms.length > 0 ? (hitGroups[0] ? hitGroups[0].some(h => h.isExact) : false) : false;
            const box2Exact = q2.terms.length > 0 ? (hitGroups[K - 1] ? hitGroups[K - 1].some(h => h.isExact) : false) : false;
            const scored = computeProximityPageScore({ cluster, totalTerms: K, box1Exact, box2Exact, bm25Secondary, isCrossPage: false });
            const matchObj = { pageObj: pObj, pageNum: pObj.pageNum, score: scored.score, isCloseMatch: scored.isCloseMatch, cluster, isCrossPage: false, snippetSourceText: pObj.rawText };
            if (!anyFuzzy) exactMatches.push(matchObj); else fuzzyMatches.push(matchObj);
          }
        }
      }

      // 9.2. Quét trên 2 TRANG LIỀN KỀ NHAU (Trang N và Trang N+1: Tính cả nối đoạn gần <= 20 từ lẫn nằm xa nhau trên 2 trang liền kề)
      if (K >= 2) {
        const singlePageMatchedNums = new Set(exactMatches.map(m => `${m.pageObj.fileName || ''}__${m.pageNum}`));
        for (let i = 0; i < pages.length - 1; i++) {
          const pA = pages[i], pB = pages[i + 1];
          // Chỉ ghép 2 trang liền kề của cùng một tệp tài liệu
          if ((pA.fileName || "") !== (pB.fileName || "") || pA.isNote || pB.isNote) continue;
          if (singlePageMatchedNums.has(`${pA.fileName || ''}__${pA.pageNum}`) && singlePageMatchedNums.has(`${pB.fileName || ''}__${pB.pageNum}`)) continue;

          const perA = pCache[i], perB = pCache[i + 1]; 
          let unionPresent = true, unionAnyFuzzy = false;
          for (let t = 0; t < K; t++) {
            const hasInA = perA[t].hits.length > 0;
            const hasInB = perB[t].hits.length > 0;
            if (!hasInA && !hasInB) { 
              unionPresent = false; break; 
            }
            const exactInA = hasInA && !perA[t].isFuzzy;
            const exactInB = hasInB && !perB[t].isFuzzy;
            if (!exactInA && !exactInB) unionAnyFuzzy = true;
          }
          if (!unionPresent) continue;

          // Lấy TOÀN BỘ 100% nội dung của Trang N và Trang N+1 để dù 2 từ khóa nằm xa nhau trên 2 trang liền kề vẫn luôn được tính!
          const fullA = pA.rawText || "";
          const fullB = pB.rawText || "";
          const bridgeText = `${fullA}\n${fullB}`;
          const bridgeObj = { 
            rawText: bridgeText, 
            nfcLowerText: `${pA.nfcLowerText || toVietnameseLowerNFC(fullA)}\n${pB.nfcLowerText || toVietnameseLowerNFC(fullB)}`, 
            asciiLowerText: `${pA.asciiLowerText || removeAccents(fullA)}\n${pB.asciiLowerText || removeAccents(fullB)}` 
          };

          const bridgeGroups = []; 
          let bridgeOk = true;
          for (let t = 0; t < K; t++) { 
            const tr = findTermOccurrencesInPage(bridgeObj, combinedTerms[t]); 
            if (tr.hits.length === 0) { bridgeOk = false; break; } 
            bridgeGroups.push(tr.hits); 
          }
          if (!bridgeOk) continue;

          const bridgeCluster = findBestProximityCluster(bridgeText, bridgeGroups);
          // Đảm bảo cụm từ thực sự vắt qua Trang A và Trang B
          if (bridgeCluster && bridgeCluster.startChar < fullA.length && bridgeCluster.endChar > fullA.length) {
            const b1Exact = q1.terms.length > 0 ? (bridgeGroups[0] ? bridgeGroups[0].some(h => h.isExact) : false) : false;
            const b2Exact = q2.terms.length > 0 ? (bridgeGroups[K - 1] ? bridgeGroups[K - 1].some(h => h.isExact) : false) : false;
            const scored = computeProximityPageScore({ 
              cluster: bridgeCluster, 
              totalTerms: K, 
              box1Exact: b1Exact, 
              box2Exact: b2Exact, 
              bm25Secondary: 1.2, 
              isCrossPage: true 
            });

            const crossMatchObj = { 
              pageObj: pA, 
              pageNum: pA.pageNum, 
              score: scored.score, 
              isCloseMatch: scored.isCloseMatch, 
              cluster: bridgeCluster, 
              isCrossPage: true, 
              crossNextPage: pB.pageNum, 
              crossNextPageObj: pB,
              snippetSourceText: bridgeText 
            };

            if (!unionAnyFuzzy) exactMatches.push(crossMatchObj);
            else fuzzyMatches.push(crossMatchObj);
          }
        }
      }

      let titleMatchScore = 0;
      combinedTerms.forEach(tObj => { 
        if (new RegExp(tObj.matcher.regex.source, 'iu').test(tObj.matcher.isAccented ? (d.nfcTitle || toVietnameseLowerNFC(d.title)) : (d.asciiTitle || removeAccents(d.title)))) {
          titleMatchScore += 6.0; 
        }
      });

      // Xây dựng danh sách trang khớp cho thanh điều hướng trong Viewer (bao gồm cả 2 trang liền kề)
      const buildRankedPagesForViewer = (matchesList) => {
        const res = [], seenP = new Set();
        matchesList.forEach(m => {
          const k1 = `${m.pageObj?.fileName || ''}__${m.pageNum}`;
          if (!seenP.has(k1)) {
            seenP.add(k1);
            res.push({ pageNum: m.pageNum, pageObj: m.pageObj, isCloseMatch: m.isCloseMatch, gapWords: m.cluster.gapWords });
          }
          if (m.isCrossPage && m.crossNextPage) {
            const k2 = `${m.pageObj?.fileName || ''}__${m.crossNextPage}`;
            if (!seenP.has(k2)) {
              seenP.add(k2);
              res.push({ pageNum: m.crossNextPage, pageObj: m.crossNextPageObj || m.pageObj, isCloseMatch: m.isCloseMatch, gapWords: m.cluster.gapWords });
            }
          }
        });
        return res;
      };

      if (exactMatches.length > 0) {
        exactMatches.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
        const bestMatch = exactMatches[0];
        const matchingFile = (d.filesList || []).find(f => f.fileName === bestMatch.pageObj.fileName) || (d.filesList ? d.filesList[0] : null);
        state.currentSearchMatchedDocsMap.set(d.id, {
          firstPageNum: bestMatch.pageNum, 
          firstFileId: matchingFile ? matchingFile.fileId : null,
          pageCount: exactMatches.length, 
          isFuzzy: false,
          rankedPages: buildRankedPagesForViewer(exactMatches)
        });
        const entry = { doc: d, docScore: bestMatch.score + titleMatchScore, isFuzzyCard: false, bestMatch, matchedPages: exactMatches, totalTerms: K };
        if (bestMatch.isCloseMatch) exactCloseItems.push(entry); else exactDistantItems.push(entry);
      } else if (fuzzyMatches.length > 0) {
        fuzzyMatches.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
        const bestMatch = fuzzyMatches[0];
        const matchingFile = (d.filesList || []).find(f => f.fileName === bestMatch.pageObj.fileName) || (d.filesList ? d.filesList[0] : null);
        state.currentSearchMatchedDocsMap.set(d.id, {
          firstPageNum: bestMatch.pageNum, 
          firstFileId: matchingFile ? matchingFile.fileId : null,
          pageCount: fuzzyMatches.length, 
          isFuzzy: true,
          rankedPages: buildRankedPagesForViewer(fuzzyMatches)
        });
        fuzzyOcrMatchedItems.push({ doc: d, docScore: bestMatch.score + titleMatchScore, isFuzzyCard: true, bestMatch, matchedPages: fuzzyMatches, totalTerms: K });
      }
    });

    exactCloseItems.sort((a, b) => b.docScore - a.docScore); 
    exactDistantItems.sort((a, b) => b.docScore - a.docScore); 
    fuzzyOcrMatchedItems.sort((a, b) => b.docScore - a.docScore);

    const totalExact = exactCloseItems.length + exactDistantItems.length;
    const tagNotice = state.currentSelectedTag !== "ALL" ? ` trong thẻ "<strong>${escapeHtml(state.currentSelectedTag)}</strong>"` : "";
    if (resultCount) {
      resultCount.innerHTML = `Tìm thấy <strong class="text-sky-800">${totalExact}</strong> bài đăng khớp${tagNotice}` +
        (exactCloseItems.length > 0 && exactDistantItems.length > 0 ? ` (${exactCloseItems.length} cùng đoạn ≤20 từ • ${exactDistantItems.length} cùng trang/2 trang liền kề)` : ``) +
        (fuzzyOcrMatchedItems.length > 0 ? ` • <strong class="text-purple-700">${fuzzyOcrMatchedItems.length}</strong> OCR mờ` : ``);
    }

    renderFolderTree(); 
    renderResults(exactCloseItems, exactDistantItems, fuzzyOcrMatchedItems);
  } catch (err) { 
    console.error("Search Error:", err); 
  }
}

window.performSearch = performSearch;

// 10. Hiển thị thẻ kết quả: Tiêu đề luôn hiển thị đầy đủ + Trích đoạn Smart Snippet 3-4 dòng
export function renderCompactDocRowHtml(itemObj, rankIdx) {
  const { doc: d, isFuzzyCard, bestMatch, matchedPages, totalTerms } = itemObj;
  const bestPageNum = bestMatch ? bestMatch.pageNum : 1;
  const pageCount = matchedPages.length, folderName = d.category || 'Tài liệu chung';
  const isClose = bestMatch ? bestMatch.isCloseMatch : true;
  
  const searchInput1 = document.getElementById('searchInput1');
  const searchInput2 = document.getElementById('searchInput2');
  const kw1Val = searchInput1 ? searchInput1.value.trim() : "";
  const kw2Val = searchInput2 ? searchInput2.value.trim() : "";

  const snippetHtml = buildProximitySnippetHtml(bestMatch, kw1Val, kw2Val);
  const proximityLabel = formatProximityBadgeLabel(bestMatch, totalTerms);

  const rowStyle = isFuzzyCard 
    ? 'bg-purple-50/40 hover:bg-purple-100/60 border-purple-200 hover:border-purple-400' 
    : (isClose ? 'bg-amber-50/40 hover:bg-sky-50/80 border-amber-300/90 hover:border-sky-400' : 'bg-white hover:bg-slate-50 border-slate-200 hover:border-slate-400');
  
  const badgeStyle = isFuzzyCard 
    ? 'text-purple-800 bg-purple-100 border-purple-200' 
    : (isClose ? 'text-amber-950 bg-amber-100 border-amber-300' : 'text-slate-700 bg-slate-100 border-slate-300');

  const targetFileObj = (d.filesList || []).find(f => f.fileName === bestMatch?.pageObj?.fileName) || (d.filesList ? d.filesList[0] : null);
  const targetFileId = targetFileObj ? targetFileObj.fileId : '';

  const directNotePage = (d.indexedPages || []).find(p => p.isNote);
  let noteBoxHtml = "";
  if (directNotePage && directNotePage.rawText && directNotePage.rawText.trim()) {
    const highlightedNote = highlightBothKeywordsInPlainText(directNotePage.rawText.trim(), kw1Val, kw2Val, true);
    noteBoxHtml = `
      <div class="bg-sky-50/80 border border-sky-200 rounded-lg p-2.5 text-xs text-slate-800 space-y-1">
        <div class="flex items-center gap-1.5 font-bold text-[11px] text-sky-900">
          <span>📝 Ghi chú / Văn bản trực tiếp:</span>
        </div>
        <div class="leading-relaxed line-clamp-4 whitespace-pre-wrap font-sans">${highlightedNote}</div>
      </div>`;
  }

  const filesList = d.filesList || [];
  let attachedFilesListHtml = "";
  if (filesList.length > 0) {
    attachedFilesListHtml = `
      <div class="flex items-center gap-1.5 flex-wrap pt-0.5">
        <span class="text-[11px] font-bold text-slate-500 shrink-0">Tệp bài đăng (${filesList.length}):</span>
        ${filesList.map(f => {
          const isMatchedFile = f.fileName === bestMatch?.pageObj?.fileName;
          const fCls = isMatchedFile 
            ? 'bg-amber-100 border-amber-300 text-amber-950 font-extrabold ring-1 ring-amber-300' 
            : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700 font-semibold';
          return `
            <button type="button" onclick="event.stopPropagation(); if(window.openOriginalAtPage) window.openOriginalAtPage('${d.id}', 1, '${f.fileId}')" class="h-6 px-2 rounded-md border text-[11px] flex items-center gap-1 transition cursor-pointer ${fCls}" title="Mở tệp ${escapeHtml(f.fileName)}">
              ${getFileBadgeMini(f.fileType)}
              <span class="truncate max-w-[120px] sm:max-w-[180px]">${escapeHtml(f.fileName)}</span>
              ${isMatchedFile ? `<span class="text-[9px] bg-amber-400 text-slate-950 px-1 rounded font-bold">Khớp</span>` : ''}
            </button>`;
        }).join('')}
      </div>`;
  }

  return `
    <div onclick="if(window.openOriginalAtPage) window.openOriginalAtPage('${d.id}', ${bestPageNum}, '${targetFileId}')" class="group cursor-pointer rounded-xl border ${rowStyle} px-3.5 sm:px-4 py-3 shadow-sm transition space-y-2.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap">
          <span class="text-[11px] sm:text-xs font-extrabold ${isFuzzyCard ? 'bg-purple-200 text-purple-900' : (isClose ? 'bg-amber-200 text-amber-950' : 'bg-slate-200 text-slate-700')} px-1.5 sm:px-2 py-0.5 rounded shrink-0">#${rankIdx + 1}</span>
          <div class="shrink-0">${renderPostFilesBadgePills(d.filesList)}</div>
          <div class="shrink-0">${getTagBadgeMini(d.tag)}</div>
          <span class="font-semibold text-sky-800 bg-sky-100/70 px-2 py-0.5 rounded text-[11px] sm:text-xs shrink-0">${escapeHtml(folderName)}</span>
          <span class="text-slate-400 font-bold shrink-0">/</span>
          <span class="font-bold text-slate-900 group-hover:text-sky-700 text-xs sm:text-[15px] break-words transition min-w-[140px] flex-1">${escapeHtml(d.title)}</span>
        </div>
        <div class="flex items-center justify-end gap-1.5 shrink-0 self-end sm:self-auto flex-wrap">
          <span class="text-[11px] font-bold ${badgeStyle} border px-2.5 py-0.5 rounded-full whitespace-nowrap">${proximityLabel}</span>
          <span class="text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-full whitespace-nowrap">${pageCount} vị trí</span>
          ${isAdmin() ? `<button type="button" onclick="event.stopPropagation(); if(window.openEditPostModal) window.openEditPostModal('${d.id}')" class="h-6 px-2 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[11px] font-bold transition cursor-pointer">✏️ Sửa bài</button>` : ''}
          ${(d.filesList && d.filesList.length > 0) ? `<button type="button" id="btn-download-${d.id}" onclick="event.stopPropagation(); if(window.downloadOrOpenFile) window.downloadOrOpenFile('${d.id}', 'download')" class="h-6 px-2 rounded bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold transition cursor-pointer" title="Tải tệp đính kèm">📥</button>` : ''}
        </div>
      </div>
      ${attachedFilesListHtml}
      ${noteBoxHtml}
      ${snippetHtml ? `<div class="text-xs text-slate-700 bg-white/90 border border-slate-200/90 rounded-lg px-3 py-2.5 leading-relaxed line-clamp-3 sm:line-clamp-4 font-normal shadow-xs">${snippetHtml}</div>` : ''}
    </div>`;
}

export function renderResults(closeItems, distantItems, fuzzyItems) {
  const resultsList = document.getElementById('resultsList');
  if (!resultsList) return;

  if (closeItems.length === 0 && distantItems.length === 0 && fuzzyItems.length === 0) {
    resultsList.innerHTML = `<div class="bg-white p-6 sm:p-8 rounded-xl text-center border border-slate-200"><p class="text-xs sm:text-sm font-semibold text-slate-600">Không tìm thấy bài đăng nào chứa nội dung phù hợp.</p></div>`;
    return;
  }

  let html = "";
  if (closeItems.length > 0) {
    html += `<div class="space-y-2.5"><div class="text-[11px] sm:text-xs font-bold text-amber-900 uppercase tracking-wider px-1">🎯 Kết quả ưu tiên 1: Xuất hiện gần nhau trong cùng câu / cùng đoạn (≤ 20 từ):</div>${closeItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  }
  if (distantItems.length > 0) {
    html += `<div class="pt-3 space-y-2.5"><div class="text-[11px] sm:text-xs font-bold text-slate-600 uppercase tracking-wider px-1">📍 Kết quả ưu tiên 2: Xuất hiện cách xa (> 20 từ) nhưng trong Cùng 1 trang hoặc 2 trang liền kề:</div>${distantItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  }
  if (fuzzyItems.length > 0) {
    html += `<div class="pt-3 space-y-2.5"><div class="text-[11px] sm:text-xs font-bold text-purple-800 uppercase tracking-wider px-1">✨ Gợi ý khớp gần đúng trên bản Scan / OCR mờ:</div>${fuzzyItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  }
  resultsList.innerHTML = html;
}

// 11. Gắn bộ lắng nghe sự kiện gõ từ khóa & Dựng giao diện Thẻ ban đầu
const debouncedSearch = debounce(performSearch, 140);
const sInp1 = document.getElementById('searchInput1');
const sInp2 = document.getElementById('searchInput2');
if (sInp1) sInp1.addEventListener('input', debouncedSearch);
if (sInp2) sInp2.addEventListener('input', debouncedSearch);

renderTagFilterPills();
