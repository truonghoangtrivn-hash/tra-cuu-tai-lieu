// ========================================================
// FILE: js/search.js
// SỬA LỖI: CHO PHÉP TÙY Ý BỎ CHỌN THẺ TỰ ĐỘNG, KHÔNG BỊ KHOÁ THẺ
// 1. Khi từ khoá trùng tên thẻ -> Tự động gợi ý chọn thẻ
// 2. Nếu người dùng bấm bỏ thẻ hoặc chọn thẻ khác -> Tôn trọng 100%, KHÔNG tự ép chọn lại
// 3. Hiển thị rõ ràng tên tệp & số trang trong từng bài đăng
// ========================================================

import { 
  auth, db, tagConfigDocRef, setDoc, updateDoc, doc, BM25_K1, BM25_B, 
  safeGetLocal, safeSetLocal, toVietnameseLowerNFC, 
  removeAccents, escapeHtml, escapeRegExp 
} from "./firebase-config.js";

import { 
  state, isAdmin, isTagSelected, toggleSelectedTag, 
  setSelectedTags, updateCustomTags 
} from "./state.js";

import { renderFolderTree, renderPostFilesBadgePills, getFileBadgeMini } from "./folder-tree.js";

import { 
  STRICT_PROXIMITY_WORDS, buildPhraseMatcher, parseSearchBoxQuery, 
  findTermOccurrencesInPage, findPhraseOccurrencesInPage, 
  findBestProximityCluster, computeProximityPageScore, 
  highlightBothKeywordsInPlainText, debounce 
} from "./search-engine.js";

// Biến ghi nhớ các thẻ do hệ thống tự động kích hoạt theo từ khóa
let autoDetectedTagsFromKeywords = new Set();
let lastQueryForAutoTag = "";
let userDismissedAutoTags = new Set();

// 1. Huy hiệu Thẻ nghiệp vụ tối giản chuẩn học thuật Harvard
export function getTagBadgeMini(tagName) {
  if (!tagName) return "";
  const t = tagName.toLowerCase();
  if (t.includes('khẩn') || t.includes('hỏa tốc')) {
    return `<span class="text-[10px] font-bold text-[#A51C30] bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md shrink-0">Chỉ đạo khẩn</span>`;
  }
  if (t.includes('sop') || t.includes('quy trình')) {
    return `<span class="text-[10px] font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md shrink-0">Quy trình SOP</span>`;
  }
  if (t.includes('checklist') || t.includes('tra nhanh')) {
    return `<span class="text-[10px] font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md shrink-0">Checklist</span>`;
  }
  return `<span class="text-[10px] font-bold text-slate-600 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-md shrink-0">${escapeHtml(tagName)}</span>`;
}

// 2. DỰNG HÀNG NÚT BẤM THẺ NGANG: "Tất cả thẻ" ➔ "PHM" ➔ "Bản trích" ➔ CÁC THẺ CÒN LẠI XẾP A-Z
export function renderTagFilterPills() {
  const container = document.getElementById('dynamicTagsList');
  const btnAll = document.getElementById('tagBtn-ALL');
  const btnCreateTagMain = document.getElementById('btnCreateTagMain');
  if (!container) return;

  if (btnCreateTagMain) {
    if (isAdmin()) btnCreateTagMain.classList.remove('hidden');
    else btnCreateTagMain.classList.add('hidden');
  }

  const isAll = isTagSelected("ALL");
  if (btnAll) {
    btnAll.className = isAll 
      ? "tag-pill-btn active px-3 py-1 rounded-full text-xs font-bold bg-[#A51C30] text-white shadow-xs transition cursor-pointer"
      : "tag-pill-btn px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200 transition cursor-pointer";
  }

  const pinnedTopTags = ["PHM", "Bản trích"];
  const allCustomTags = state.customTags || [];

  const pinnedList = [];
  pinnedTopTags.forEach(pName => {
    const found = allCustomTags.find(t => t.trim().toLowerCase() === pName.toLowerCase());
    pinnedList.push(found || pName);
  });

  const otherTags = allCustomTags.filter(t => {
    if (!t) return false;
    const cleanT = t.trim();
    if (cleanT === "Tài liệu chung" || cleanT === "ALL" || cleanT === "Tất cả") return false;
    return !pinnedTopTags.some(p => p.toLowerCase() === cleanT.toLowerCase());
  });

  otherTags.sort((a, b) => a.localeCompare(b, 'vi', { sensitivity: 'base' }));

  const displayTagsList = [...pinnedList, ...otherTags];

  container.innerHTML = displayTagsList.map(tag => {
    const isSelected = isTagSelected(tag);
    const activeClass = isSelected 
      ? "bg-[#A51C30] text-white font-bold shadow-xs border border-[#A51C30]" 
      : "bg-white text-slate-700 hover:bg-slate-50 border border-slate-300 font-medium";

    return `
      <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs transition cursor-pointer select-none ${activeClass}" onclick="window.selectTagFilter('${escapeHtml(tag)}')">
        <span>${isSelected ? '✓ ' : ''}${escapeHtml(tag)}</span>
        ${isAdmin() ? `
          <button type="button" onclick="event.stopPropagation(); window.promptRenameTagByName('${escapeHtml(tag)}')" class="w-3.5 h-3.5 ml-0.5 flex items-center justify-center rounded-full hover:bg-black/20 text-[10px] font-bold leading-none cursor-pointer" title="Đổi tên thẻ">✏️</button>
          <button type="button" onclick="event.stopPropagation(); window.promptDeleteTagByName('${escapeHtml(tag)}')" class="w-3.5 h-3.5 flex items-center justify-center rounded-full hover:bg-black/20 text-[10px] font-bold leading-none cursor-pointer" title="Xóa thẻ">&times;</button>
        ` : ''}
      </div>`;
  }).join('');
}

// 3. Chọn / Bỏ chọn Thẻ lọc tra cứu (TÔN TRỌNG THAO TÁC NGƯỜI DÙNG)
window.selectTagFilter = (tagName) => {
  if (tagName === "ALL" || tagName === "Tất cả") {
    // Người dùng bấm "Tất cả thẻ" -> Đưa toàn bộ các thẻ tự nhận diện vào danh sách bỏ qua
    autoDetectedTagsFromKeywords.forEach(t => userDismissedAutoTags.add(t));
    autoDetectedTagsFromKeywords.clear();
  } else if (state.currentSelectedTags.has(tagName)) {
    // Thẻ này đang được chọn mà người dùng bấm vào -> Tức là muốn BỎ CHỌN thẻ này
    userDismissedAutoTags.add(tagName);
    autoDetectedTagsFromKeywords.delete(tagName);
  } else {
    // Người dùng chủ động chọn lại thẻ này
    userDismissedAutoTags.delete(tagName);
  }

  toggleSelectedTag(tagName);
  renderTagFilterPills();
  performSearch();
};

// 4. Tạo, Sửa tên & Xóa Thẻ nghiệp vụ
window.promptCreateTag = async (fromUploadModal = false) => {
  if (!isAdmin()) return;
  const name = prompt("Nhập tên Thẻ nghiệp vụ mới (vd: VAECO, Chỉ đạo khẩn, SOP...):");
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
  if (window.renderFolderTree) window.renderFolderTree();
  if (window.updateUploadTagDropdown) window.updateUploadTagDropdown();
  if (fromUploadModal && window.toggleUploadTagSelection) {
    window.toggleUploadTagSelection(cleanName);
  }
};

window.promptRenameTagByName = async (oldName) => {
  if (!isAdmin()) return;
  if (!oldName) return;

  const newNameRaw = prompt(`✏️ Đổi tên thẻ "${oldName}" thành:`, oldName);
  if (!newNameRaw || !newNameRaw.trim() || newNameRaw.trim() === oldName) return;
  const newName = newNameRaw.trim();

  if (state.customTags.some(t => t.toLowerCase() === newName.toLowerCase() && t.toLowerCase() !== oldName.toLowerCase())) {
    alert(`Thẻ "${newName}" đã tồn tại!`);
    return;
  }

  const idx = state.customTags.findIndex(t => t.toLowerCase() === oldName.toLowerCase());
  if (idx !== -1) {
    state.customTags[idx] = newName;
  } else {
    state.customTags.push(newName);
  }

  updateCustomTags(state.customTags);

  if (state.currentSelectedTags.has(oldName)) {
    state.currentSelectedTags.delete(oldName);
    state.currentSelectedTags.add(newName);
  }

  try {
    await setDoc(tagConfigDocRef, { tags: state.customTags, updatedAt: Date.now() }, { merge: true });

    for (const d of state.allDocuments) {
      const docTags = Array.isArray(d.tags) && d.tags.length > 0 ? d.tags : (d.tag ? [d.tag] : []);
      if (docTags.includes(oldName)) {
        const updatedTags = docTags.map(t => (t === oldName ? newName : t));
        for (const docId of (d.allDocIds || [d.id])) {
          await updateDoc(doc(db, "tai_lieu_trien_khai", docId), {
            tag: updatedTags[0] || "Thông báo nghiệp vụ",
            tags: updatedTags,
            category: updatedTags[0] || "Tài liệu chung"
          });
        }
      }
    }

    if (window.loadDocuments) await window.loadDocuments();
    renderTagFilterPills();
    if (window.renderFolderTree) window.renderFolderTree();
    performSearch();
  } catch (e) {
    alert("Lỗi khi cập nhật tên thẻ: " + e.message);
  }
};

window.promptDeleteTagByName = async (tagName) => {
  if (!isAdmin()) return;
  if (!tagName) return;

  if (state.customTags.length <= 1) {
    alert("Cần giữ lại ít nhất 1 thẻ nghiệp vụ!");
    return;
  }

  if (!confirm(`Bạn có chắc muốn xóa thẻ "${tagName}"?`)) return;

  state.customTags = state.customTags.filter(t => t.toLowerCase() !== tagName.toLowerCase());
  updateCustomTags(state.customTags);
  state.currentSelectedTags.delete(tagName);
  if (state.currentSelectedTags.size === 0) {
    state.currentSelectedTags.add("ALL");
  }

  try {
    await setDoc(tagConfigDocRef, { tags: state.customTags, updatedAt: Date.now() }, { merge: true });
  } catch (e) {
    console.error("Lỗi xóa thẻ trên Firebase:", e);
  }

  renderTagFilterPills();
  if (window.renderFolderTree) window.renderFolderTree();
  if (window.updateUploadTagDropdown) window.updateUploadTagDropdown();
  performSearch();
};

window.promptRenameTag = (tagIdx) => {
  const tagName = state.customTags[tagIdx];
  if (tagName) window.promptRenameTagByName(tagName);
};

window.promptDeleteTag = (tagIdx) => {
  const tagName = state.customTags[tagIdx];
  if (tagName) window.promptDeleteTagByName(tagName);
};

// 5. Tự động bật thẻ khi từ khóa trùng tên thẻ (KHÔNG ÉP BUỘC NẾU NGƯỜI DÙNG ĐÃ BỎ)
function autoDetectAndActivateTagsFromKeywords(kw1, kw2) {
  const combinedRaw = `${kw1 || ""} ${kw2 || ""}`.trim();
  
  // Nếu từ khóa trong ô tìm kiếm không thay đổi (ví dụ người dùng vừa bấm đổi thẻ), KHÔNG can thiệp
  if (combinedRaw === lastQueryForAutoTag) {
    return;
  }

  lastQueryForAutoTag = combinedRaw;

  if (!combinedRaw) {
    if (autoDetectedTagsFromKeywords.size > 0) {
      autoDetectedTagsFromKeywords.forEach(tag => state.currentSelectedTags.delete(tag));
      autoDetectedTagsFromKeywords.clear();
      if (state.currentSelectedTags.size === 0) {
        state.currentSelectedTags.add("ALL");
      }
      renderTagFilterPills();
    }
    userDismissedAutoTags.clear();
    return;
  }

  const nfcQuery = toVietnameseLowerNFC(combinedRaw);
  const asciiQuery = removeAccents(combinedRaw);
  let foundAnyTag = false;

  state.customTags.forEach(tag => {
    if (!tag || tag === "Tài liệu chung") return;
    if (userDismissedAutoTags.has(tag)) return; // Bỏ qua nếu người dùng đã chủ động tắt thẻ này

    const tagNfc = toVietnameseLowerNFC(tag);
    const tagAscii = removeAccents(tag);

    try {
      const regexPattern = new RegExp(`(^|\\s)${escapeRegExp(tagNfc)}($|\\s)`, 'i');
      const asciiRegexPattern = new RegExp(`(^|\\s)${escapeRegExp(tagAscii)}($|\\s)`, 'i');

      if (regexPattern.test(nfcQuery) || asciiRegexPattern.test(asciiQuery) || nfcQuery === tagNfc || asciiQuery === tagAscii) {
        foundAnyTag = true;
        if (!state.currentSelectedTags.has(tag)) {
          state.currentSelectedTags.delete("ALL");
          state.currentSelectedTags.add(tag);
          autoDetectedTagsFromKeywords.add(tag);
        }
      }
    } catch (e) {}
  });

  if (foundAnyTag) {
    renderTagFilterPills();
  }
}

// 6. Quản lý Lịch sử tìm kiếm & Gợi ý
function cleanupNoisyHistoryList(arr) {
  if (!Array.isArray(arr)) return [];
  const filtered = arr
    .map(s => String(s || '').trim().replace(/\s+/g, ' '))
    .filter(s => s.length >= 2 && !/^['`~^./\\-]+$/.test(s));

  const sorted = [...new Set(filtered)].sort((a, b) => b.length - a.length);
  const cleanList = [];

  for (const item of sorted) {
    const isPrefixOfLonger = cleanList.some(longer => {
      const longL = longer.toLowerCase();
      const itemL = item.toLowerCase();
      return longL.startsWith(itemL) && (longL.length - itemL.length <= 5);
    });

    if (!isPrefixOfLonger) {
      cleanList.push(item);
    }
  }

  return cleanList.slice(0, 15);
}

export function renderSearchHistoryDatalists() {
  try {
    let h1 = JSON.parse(safeGetLocal('search_history_kw1') || '[]');
    let h2 = JSON.parse(safeGetLocal('search_history_kw2') || '[]');

    h1 = cleanupNoisyHistoryList(h1);
    h2 = cleanupNoisyHistoryList(h2);

    safeSetLocal('search_history_kw1', JSON.stringify(h1));
    safeSetLocal('search_history_kw2', JSON.stringify(h2));

    const dl1 = document.getElementById('searchHistoryList1');
    const dl2 = document.getElementById('searchHistoryList2');
    if (dl1) dl1.innerHTML = h1.map(val => `<option value="${escapeHtml(val)}"></option>`).join('');
    if (dl2) dl2.innerHTML = h2.map(val => `<option value="${escapeHtml(val)}"></option>`).join('');
  } catch (e) {}
}

export function saveSearchTermToHistory(boxNum, term) {
  const clean = (term || "").trim().replace(/\s+/g, ' ');
  if (!clean || clean.length < 2 || /^['`~^./\\-]+$/.test(clean)) return;

  try {
    const key = `search_history_kw${boxNum}`;
    let list = JSON.parse(safeGetLocal(key) || '[]');
    const cleanLower = clean.toLowerCase();

    list = list.filter(x => {
      const xL = x.toLowerCase().trim();
      if (xL === cleanLower) return false;
      if (cleanLower.startsWith(xL) && (cleanLower.length - xL.length <= 5)) return false;
      return true;
    });

    list = [clean, ...list];
    list = cleanupNoisyHistoryList(list);
    safeSetLocal(key, JSON.stringify(list));
    renderSearchHistoryDatalists();
  } catch (e) {}
}

window.clearSearchHistory = (boxNum = 0) => {
  try {
    if (boxNum === 1 || boxNum === 0) safeSetLocal('search_history_kw1', '[]');
    if (boxNum === 2 || boxNum === 0) safeSetLocal('search_history_kw2', '[]');
    renderSearchHistoryDatalists();
  } catch (e) {}
};

window.clearSearchBox = (boxNum) => { 
  const searchInput1 = document.getElementById('searchInput1');
  const searchInput2 = document.getElementById('searchInput2');
  if (boxNum === 1 || boxNum === 0) if (searchInput1) searchInput1.value = ""; 
  if (boxNum === 2 || boxNum === 0) if (searchInput2) searchInput2.value = ""; 
  lastQueryForAutoTag = "";
  userDismissedAutoTags.clear();
  autoDetectedTagsFromKeywords.clear();
  performSearch(); 
};

window.saveCurrentSearchInputsToHistory = () => {
  const s1 = document.getElementById('searchInput1');
  const s2 = document.getElementById('searchInput2');
  if (s1 && s1.value.trim()) saveSearchTermToHistory(1, s1.value);
  if (s2 && s2.value.trim()) saveSearchTermToHistory(2, s2.value);
};

// ============================================================================
// 7. ĐỊNH DẠNG NHÃN VỊ TRÍ TRANG: GHI RÕ TÊN TỆP VÀ SỐ TRANG CỤ THỂ
// ============================================================================
export function formatProximityBadgeLabel(bestMatch, docItem = null) {
  if (!bestMatch) return `Trang 1`;
  const pageObj = bestMatch.pageObj;
  const fileName = pageObj?.fileName || "";
  const filesList = docItem?.filesList || [];
  const hasMultipleFiles = filesList.length > 1;

  let pageStr = `Trang ${bestMatch.pageNum || 1}`;
  if (pageObj?.sheetName) pageStr = `Sheet: ${pageObj.sheetName}`;
  else if (pageObj?.isNote) pageStr = `Ghi chú`;
  else if (bestMatch.isCrossPage) {
    pageStr = `Trang ${bestMatch.pageNum}-${bestMatch.crossNextPage || (bestMatch.pageNum + 1)}`;
  }

  if (hasMultipleFiles && fileName) {
    return `${fileName} • ${pageStr}`;
  }
  return pageStr;
}

// 8. Tìm ranh giới câu trọn vẹn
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

// 9. Trích đoạn ngữ cảnh trọn câu (Smart Snippet)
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

// 10. Thuật toán tra cứu 2 từ khóa kết hợp (Lọc Đa Thẻ)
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

    autoDetectAndActivateTagsFromKeywords(kw1, kw2);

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

    const isSearchAllTags = isTagSelected("ALL");
    const filteredDocs = state.allDocuments.filter(d => {
      if (isSearchAllTags) return true;
      
      const docTagsList = [
        ...(Array.isArray(d.tags) ? d.tags : []),
        ...(d.tag ? [d.tag] : []),
        ...(d.category ? [d.category] : [])
      ].filter((t, idx, arr) => t && t.trim() && arr.indexOf(t) === idx);

      if (docTagsList.length === 0) docTagsList.push("Tài liệu chung");
      return docTagsList.some(t => state.currentSelectedTags.has(t));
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

      if (K >= 2) {
        const singlePageMatchedNums = new Set(exactMatches.map(m => `${m.pageObj.fileName || ''}__${m.pageNum}`));
        for (let i = 0; i < pages.length - 1; i++) {
          const pA = pages[i], pB = pages[i + 1];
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
    const selectedTagsListStr = isSearchAllTags ? "" : Array.from(state.currentSelectedTags).join(", ");
    const tagNotice = selectedTagsListStr ? ` trong thẻ "<strong>${escapeHtml(selectedTagsListStr)}</strong>"` : "";
    if (resultCount) {
      resultCount.innerHTML = `Tìm thấy <strong class="text-[#A51C30]">${totalExact}</strong> bài đăng khớp${tagNotice}`;
    }

    renderFolderTree(); 
    renderResults(exactCloseItems, exactDistantItems, fuzzyOcrMatchedItems);
  } catch (err) { 
    console.error("Search Error:", err); 
  }
}

window.performSearch = performSearch;

// ============================================================================
// 11. THẺ KẾT QUẢ TỐI GIẢN CHUẨN HARVARD: CHỈ RÕ TÊN TỆP VÀ SỐ TRANG CỤ THỂ
// ============================================================================
export function renderCompactDocRowHtml(itemObj, rankIdx) {
  const { doc: d, isFuzzyCard, bestMatch } = itemObj;
  const bestPageNum = bestMatch ? bestMatch.pageNum : 1;
  const folderName = d.category || 'Tài liệu chung';
  const isClose = bestMatch ? bestMatch.isCloseMatch : true;
  
  const searchInput1 = document.getElementById('searchInput1');
  const searchInput2 = document.getElementById('searchInput2');
  const kw1Val = searchInput1 ? searchInput1.value.trim() : "";
  const kw2Val = searchInput2 ? searchInput2.value.trim() : "";

  const snippetHtml = buildProximitySnippetHtml(bestMatch, kw1Val, kw2Val);
  
  const pageLabel = formatProximityBadgeLabel(bestMatch, d);

  const cardBorderAccent = isFuzzyCard 
    ? 'border-purple-200 hover:border-purple-300 bg-white' 
    : (isClose ? 'border-slate-200 hover:border-[#A51C30] bg-white' : 'border-slate-200 hover:border-slate-300 bg-white');

  const targetFileObj = (d.filesList || []).find(f => f.fileName === bestMatch?.pageObj?.fileName) || (d.filesList ? d.filesList[0] : null);
  const targetFileId = targetFileObj ? targetFileObj.fileId : '';
  const targetFileName = targetFileObj ? targetFileObj.fileName : '';

  const docTags = [
    ...(Array.isArray(d.tags) ? d.tags : []),
    ...(d.tag ? [d.tag] : []),
    ...(d.category ? [d.category] : [])
  ].filter((t, idx, arr) => t && t.trim() && arr.indexOf(t) === idx);

  if (docTags.length === 0) docTags.push("Tài liệu chung");
  const allTagsBadgesHtml = docTags.map(t => getTagBadgeMini(t)).join('');

  const directNotePage = (d.indexedPages || []).find(p => p.isNote);
  let noteBoxHtml = "";
  if (directNotePage && directNotePage.rawText && directNotePage.rawText.trim()) {
    const highlightedNote = highlightBothKeywordsInPlainText(directNotePage.rawText.trim(), kw1Val, kw2Val, true);
    noteBoxHtml = `
      <div class="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs text-slate-800 space-y-1">
        <div class="flex items-center gap-1.5 font-bold text-[11px] text-[#A51C30]">
          <span>📝 Ghi chú văn bản / Chỉ đạo:</span>
        </div>
        <div class="leading-relaxed line-clamp-4 whitespace-pre-wrap font-sans">${highlightedNote}</div>
      </div>`;
  }

  const filesList = d.filesList || [];
  let attachedFilesListHtml = "";
  if (filesList.length > 0) {
    attachedFilesListHtml = `
      <div class="flex items-center gap-1.5 flex-wrap pt-0.5">
        <span class="text-[11px] font-medium text-slate-400 shrink-0">Tệp:</span>
        ${filesList.map((f, fIdx) => {
          const isMatchedFile = f.fileName === bestMatch?.pageObj?.fileName;
          const fCls = isMatchedFile 
            ? 'bg-rose-50 border-[#A51C30]/50 text-[#A51C30] font-bold shadow-2xs ring-1 ring-rose-200' 
            : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 font-medium';
          
          return `
            <button type="button" onclick="event.stopPropagation(); window.saveCurrentSearchInputsToHistory(); if(window.openOriginalAtPage) window.openOriginalAtPage('${d.id}', ${isMatchedFile ? bestPageNum : 1}, '${f.fileId}')" class="h-6 px-2 rounded border text-[11px] flex items-center gap-1.5 transition cursor-pointer ${fCls}" title="Mở tệp #${fIdx + 1}: ${escapeHtml(f.fileName)}">
              ${getFileBadgeMini(f.fileType)}
              <span class="truncate max-w-[150px] sm:max-w-[240px]">#${fIdx + 1}: ${escapeHtml(f.fileName)}</span>
              ${isMatchedFile ? `<span class="text-[9px] bg-[#A51C30] text-white px-1.5 py-0.2 rounded font-bold whitespace-nowrap">Khớp Trang ${bestPageNum}</span>` : ''}
            </button>`;
        }).join('')}
      </div>`;
  }

  return `
    <div onclick="window.saveCurrentSearchInputsToHistory(); if(window.openOriginalAtPage) window.openOriginalAtPage('${d.id}', ${bestPageNum}, '${targetFileId}')" class="harvard-result-card group cursor-pointer rounded-xl border ${cardBorderAccent} px-4 py-3.5 space-y-2.5">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
          <span class="text-xs font-bold text-slate-400 shrink-0">#${rankIdx + 1}</span>
          <div class="flex items-center gap-1 shrink-0 flex-wrap">${allTagsBadgesHtml}</div>
          <span class="font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded text-[11px] sm:text-xs shrink-0">${escapeHtml(folderName)}</span>
          <span class="text-slate-300 font-bold shrink-0">/</span>
          <span class="font-bold text-slate-900 group-hover:text-[#A51C30] text-sm sm:text-base break-words transition min-w-[140px] flex-1 tracking-tight">${escapeHtml(d.title)}</span>
        </div>
        <div class="shrink-0">
          <span class="text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 px-2.5 py-1 rounded-md transition shadow-2xs">${escapeHtml(pageLabel)}</span>
        </div>
      </div>

      ${attachedFilesListHtml}
      ${noteBoxHtml}

      ${snippetHtml ? `
        <div class="text-xs text-slate-700 bg-slate-50 border-l-3 border-[#A51C30] border-t border-r border-b border-slate-200/80 rounded-r-lg px-3.5 py-2.5 leading-relaxed space-y-1">
          ${(filesList.length > 1 && targetFileName) ? `
            <div class="flex items-center gap-1 text-[11px] font-bold text-[#A51C30]">
              <span>📍 Khớp tại: 📄 ${escapeHtml(targetFileName)} • Trang ${bestPageNum}</span>
            </div>
          ` : ''}
          <div class="line-clamp-3 sm:line-clamp-4 font-normal text-slate-800">${snippetHtml}</div>
        </div>
      ` : ''}
    </div>`;
}

export function renderResults(closeItems, distantItems, fuzzyItems) {
  const resultsList = document.getElementById('resultsList');
  if (!resultsList) return;

  if (closeItems.length === 0 && distantItems.length === 0 && fuzzyItems.length === 0) {
    resultsList.innerHTML = `<div class="bg-white p-6 sm:p-8 rounded-xl text-center border border-slate-200 harvard-search-card"><p class="text-xs sm:text-sm font-semibold text-slate-600">Không tìm thấy bài đăng nào chứa nội dung phù hợp.</p></div>`;
    return;
  }

  let html = "";
  if (closeItems.length > 0) {
    html += `<div class="space-y-2.5"><div class="text-xs font-extrabold text-[#A51C30] uppercase tracking-wider px-1">Kết quả khớp gần nhau (≤ 20 từ):</div>${closeItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  }
  if (distantItems.length > 0) {
    html += `<div class="pt-3 space-y-2.5"><div class="text-xs font-bold text-slate-500 uppercase tracking-wider px-1">Kết quả cùng trang / 2 trang liền kề:</div>${distantItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  }
  if (fuzzyItems.length > 0) {
    html += `<div class="pt-3 space-y-2.5"><div class="text-xs font-bold text-slate-500 uppercase tracking-wider px-1">Gợi ý khớp trên bản Scan mờ:</div>${fuzzyItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  }
  resultsList.innerHTML = html;
}

// 12. Gắn bộ lắng nghe sự kiện tra cứu
const debouncedSearch = debounce(performSearch, 140);
const sInp1 = document.getElementById('searchInput1');
const sInp2 = document.getElementById('searchInput2');

if (sInp1) {
  sInp1.addEventListener('input', debouncedSearch);
  sInp1.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      saveSearchTermToHistory(1, sInp1.value);
    }
  });
}

if (sInp2) {
  sInp2.addEventListener('input', debouncedSearch);
  sInp2.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      saveSearchTermToHistory(2, sInp2.value);
    }
  });
}

// Khởi tạo hiển thị thẻ và nạp lịch sử
renderTagFilterPills();
renderSearchHistoryDatalists();
