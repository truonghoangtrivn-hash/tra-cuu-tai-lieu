// ============================================================================
// FILE: js/app.js
// BƯỚC 1: KẾ THỪA HỘP KHOANH, GHI CHÚ THEO TRANG VÀ ĐỊNH DẠNG TỰA ĐỀ TRÍCH "..."
// ============================================================================
// 1. Tự động sao chép toàn bộ Hộp khoanh (Drawings) & Ghi chú theo trang (Annotations)
//    của đúng các trang được trích xuất sang Bản trích mới độc lập
// 2. Tự động chuyển đổi số trang tương ứng (Trang 72 ➔ Trang 1, Trang 73 ➔ Trang 2...)
// 3. Chuẩn hóa tựa đề Bản trích có dấu ngoặc kép: Trích "[Tên tài liệu gốc]" - [Tựa đề phụ]
// 4. Giữ nguyên 100% cơ chế an toàn dữ liệu, mặc định nhập tay và khung nhập riêng từng tệp
// ============================================================================

import { 
  app, auth, db, colRef, fileChunksColRef, folderConfigDocRef, tagConfigDocRef, synonymConfigDocRef,
  binaryCache, pdfDocumentCache, MAX_TEXT_CHARS, MAX_BASE64_CHARS,
  safeGetLocal, safeSetLocal, cleanAndNormalizeVietnameseText, 
  toVietnameseLowerNFC, removeAccents, escapeHtml, escapeRegExp, 
  extractCleanTextFromExcelWorkbook, base64DataUrlToUint8Array,
  signInWithEmailAndPassword, signOut, onAuthStateChanged,
  addDoc, getDocs, getDoc, setDoc, deleteDoc, doc, updateDoc,
  query, where, serverTimestamp
} from "./firebase-config.js";

import { 
  state, isAdmin, setCurrentUserRole, setAllDocuments, 
  updateCustomFolders, updateCustomTags, updateCustomSynonyms,
  DEFAULT_AVIATION_SYNONYMS 
} from "./state.js";

import { 
  renderFolderTree, getFileBadgeMini, renderPostFilesBadgePills,
  updateMoveFolderDropdown, getDocEffectiveTags, getUnifiedCategoriesList 
} from "./folder-tree.js";

import { 
  renderSearchHistoryDatalists, saveSearchTermToHistory, performSearch,
  renderTagFilterPills 
} from "./search.js";

import { 
  loadAndDisplayViewerFile, renderViewerAttachedFilesTabs, 
  scrollToRawPageAnchor, fetchAttachedFileBinary 
} from "./viewer.js";

import "./drawing.js";

import { setupTextSelectionListener } from "./notes.js";

import { 
  pdfState, extractPDFBufferWithSmartOCR, extractImageFileWithSuperOCR, readFileAsDataURL 
} from "./pdf-engine.js";

// Biến lưu trữ văn bản ghi đè thủ công
let userManualFullTextOverride = null;

// Tập hợp lưu trữ các thẻ nghiệp vụ đang được chọn cho bài đăng trong uploadModal
let selectedUploadTags = new Set(["Tài liệu chung"]);

// Trạng thái chế độ "✂️ Tạo bản trích"
let isExtractModeActive = false;
let extractSourceDoc = null;
let extractSourceFile = null;
let extractAnchorPage = 1;
let extractTotalPages = 1;
let extractSelectedPagesSet = new Set([1]);

// Danh sách các gợi ý từ đồng nghĩa phát hiện ngầm & Danh sách từ đã bấm "Bỏ qua"
let pendingSynonymSuggestions = [];
let ignoredSynonymKeys = new Set();

try {
  const savedIgnored = safeGetLocal('ignored_synonym_keys_v42');
  if (savedIgnored) {
    const parsed = JSON.parse(savedIgnored);
    if (Array.isArray(parsed)) ignoredSynonymKeys = new Set(parsed);
  }
  const savedPending = safeGetLocal('pending_synonym_suggestions_v42');
  if (savedPending) {
    const parsed = JSON.parse(savedPending);
    if (Array.isArray(parsed)) pendingSynonymSuggestions = parsed;
  }
} catch (e) {}

// 1. Tham chiếu các phần tử giao diện
const fileInput = document.getElementById('fileInput');
const docTitle = document.getElementById('docTitle');
const docContent = document.getElementById('docContent');
const charCount = document.getElementById('charCount');
const saveBtn = document.getElementById('saveBtn');
const statusBadge = document.getElementById('statusBadge');
const errorBox = document.getElementById('errorBox');
const reloadBtn = document.getElementById('reloadBtn');
const folderTreeContainer = document.getElementById('folderTreeContainer');
const docCategorySelect = document.getElementById('docCategorySelect');
const docTagSelect = document.getElementById('docTagSelect');
const totalDocsCountBadge = document.getElementById('totalDocsCountBadge');
const skipFileOcrCheckbox = document.getElementById('skipFileOcrCheckbox');

document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

// 2. Phân quyền Người dùng & Quản trị viên (Admin / User)
function applyRolePermissionsUI() {
  const loginOverlay = document.getElementById('loginOverlay');
  const roleBadge = document.getElementById('userRoleBadge');
  const headerUploadBtn = document.getElementById('headerUploadBtn');
  const headerSynonymsBtn = document.getElementById('headerSynonymsBtn');
  const btnCreateFolderMain = document.getElementById('btnCreateFolderMain');
  const btnCreateTagMain = document.getElementById('btnCreateTagMain');
  const treeFooterHint = document.getElementById('treeFooterHint');
  const switchModeBtn = document.getElementById('switchModeBtn');
  const viewerCreateExtractBtn = document.getElementById('viewerCreateExtractBtn');

  if (!auth.currentUser || !state.currentUserRole) {
    if (loginOverlay) {
      loginOverlay.classList.remove('hidden'); 
      loginOverlay.classList.add('flex');
    }
    return;
  }
  if (loginOverlay) {
    loginOverlay.classList.add('hidden'); 
    loginOverlay.classList.remove('flex');
  }

  if (isAdmin()) {
    if (roleBadge) {
      roleBadge.textContent = "👑 Admin";
      roleBadge.className = "inline-flex items-center text-[11px] sm:text-xs bg-amber-500/20 text-amber-300 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-bold border border-amber-500/40";
    }
    if (headerUploadBtn) { headerUploadBtn.classList.remove('hidden'); headerUploadBtn.classList.add('flex'); }
    if (headerSynonymsBtn) { headerSynonymsBtn.classList.remove('hidden'); headerSynonymsBtn.classList.add('flex'); }
    if (btnCreateFolderMain) btnCreateFolderMain.classList.remove('hidden');
    if (btnCreateTagMain) btnCreateTagMain.classList.remove('hidden');
    if (treeFooterHint) treeFooterHint.textContent = "Kéo thả tên bài đăng vào thẻ để phân loại";
    if (switchModeBtn) switchModeBtn.classList.remove('hidden');
    if (viewerCreateExtractBtn) viewerCreateExtractBtn.classList.remove('hidden');
    updatePendingSynonymsBadgeUI();
  } else {
    if (roleBadge) {
      roleBadge.textContent = "👤 User";
      roleBadge.className = "inline-flex items-center text-[11px] sm:text-xs bg-slate-800 text-sky-300 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-bold border border-slate-700";
    }
    if (headerUploadBtn) { headerUploadBtn.classList.add('hidden'); headerUploadBtn.classList.remove('flex'); }
    if (headerSynonymsBtn) { headerSynonymsBtn.classList.add('hidden'); headerSynonymsBtn.classList.remove('flex'); }
    if (btnCreateFolderMain) btnCreateFolderMain.classList.add('hidden');
    if (btnCreateTagMain) btnCreateTagMain.classList.add('hidden');
    if (treeFooterHint) treeFooterHint.textContent = "Chọn thẻ hoặc nhấn vào bài đăng để xem";
    if (switchModeBtn) switchModeBtn.classList.add('hidden');
    if (viewerCreateExtractBtn) viewerCreateExtractBtn.classList.add('hidden');
    if (window.closeSynonymsModal) window.closeSynonymsModal();
  }
  renderFolderTree(); 
  renderTagFilterPills();
  performSearch();
}

// 3. Lắng nghe trạng thái đăng nhập
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    setCurrentUserRole(null);
    setAllDocuments([]);
    state.currentSearchMatchedDocsMap.clear();
    binaryCache.clear(); 
    pdfDocumentCache.clear();
    if (totalDocsCountBadge) totalDocsCountBadge.textContent = "0";
    if (statusBadge) {
      statusBadge.textContent = "Chưa đăng nhập";
      statusBadge.className = "hidden md:inline-flex items-center text-xs bg-slate-800 text-slate-300 px-3 py-1.5 rounded-full font-medium border border-slate-700";
    }
    const resultsList = document.getElementById('resultsList');
    if (resultsList) resultsList.innerHTML = "";
    if (folderTreeContainer) {
      folderTreeContainer.innerHTML = `<div class="text-xs text-slate-400 italic text-center py-10">Vui lòng đăng nhập để tải danh mục...</div>`;
    }
    applyRolePermissionsUI(); 
    return;
  }

  let resolvedRole = 'user';
  if ((user.email || "").toLowerCase() === 'admin@tailieu.local') {
    resolvedRole = 'admin';
  } else {
    try {
      const roleSnap = await getDoc(doc(db, "tai_lieu_roles", user.uid));
      if (roleSnap.exists() && roleSnap.data()?.role === 'admin') resolvedRole = 'admin';
    } catch (err) {}
  }

  setCurrentUserRole(resolvedRole);
  applyRolePermissionsUI();
  await loadDocuments();
});

window.handleLoginSubmit = async (e) => {
  if (e) e.preventDefault();
  const rawUser = (document.getElementById('loginUsername')?.value || "").trim();
  const password = document.getElementById('loginPassword')?.value || "";
  const errBox = document.getElementById('loginErrorBox');
  const submitBtn = document.getElementById('loginSubmitBtn');
  if (!rawUser || !password) return;

  const email = rawUser.includes('@') ? rawUser : `${rawUser.toLowerCase()}@tailieu.local`;
  if (errBox) errBox.classList.add('hidden'); 
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Đang xác thực..."; }

  try {
    await signInWithEmailAndPassword(auth, email, password);
    const passEl = document.getElementById('loginPassword');
    if (passEl) passEl.value = "";
  } catch (err) {
    if (errBox) {
      errBox.textContent = `Sai tên đăng nhập/mật khẩu hoặc tài khoản chưa kích hoạt (${err.code || err.message})`;
      errBox.classList.remove('hidden');
    }
  } finally {
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Đăng nhập"; }
  }
};

window.handleLogout = async () => {
  if (window.closeViewerModal) window.closeViewerModal(); 
  if (window.closeSynonymsModal) window.closeSynonymsModal();
  await window.closeUploadModal(); 
  if (window.closeMoveModal) window.closeMoveModal(); 
  if (window.closeEditAllTextModal) window.closeEditAllTextModal();

  const uEl = document.getElementById('loginUsername');
  const pEl = document.getElementById('loginPassword');
  const errBox = document.getElementById('loginErrorBox');
  if (uEl) uEl.value = ""; 
  if (pEl) pEl.value = "";
  if (errBox) errBox.classList.add('hidden'); 
  if (errorBox) errorBox.classList.add('hidden');

  try { await signOut(auth); } catch (err) {}
};

// ============================================================================
// 4. BỘ DÒ TÌM & GỢI Ý TỪ ĐỒNG NGHĨA CHẠY NGẦM
// ============================================================================
const VIETNAMESE_STOPWORDS_PREFIX = new Set([
  "các", "những", "của", "cho", "tại", "về", "theo", "bởi", "với", "được", 
  "trong", "là", "như", "và", "hoặc", "từ", "đến", "có", "không", "phải", 
  "sẽ", "đang", "đã", "khi", "để", "nếu", "thì", "mà", "trên", "dưới", "qua",
  "vào", "ra", "lên", "xuống", "một", "hai", "ba", "bốn", "năm", "mọi", "từng"
]);

const IGNORED_PARENTHETICAL_NOISE = new Set([
  "đã ký", "tùy chọn", "nếu có", "xem phụ lục", "như trên", "bản sao", "bản chính",
  "tiếp theo", "chi tiết", "ví dụ", "vd", "chú ý", "lưu ý", "ghi chú", "trang", "phần",
  "mục", "điều", "khoản", "chương", "bảng", "hình", "số", "ngày", "tháng", "năm"
]);

function isPairOrAcronymAlreadyInDictionary(wordA, wordB) {
  const aNfc = toVietnameseLowerNFC((wordA || "").trim());
  const bNfc = toVietnameseLowerNFC((wordB || "").trim());
  if (!aNfc || !bNfc || aNfc === bNfc) return true;

  const list = Array.isArray(state.customSynonyms) ? state.customSynonyms : [];
  for (const group of list) {
    const wordsNfc = (group.words || []).map(w => toVietnameseLowerNFC(w.trim()));
    if (wordsNfc.includes(aNfc) && wordsNfc.includes(bNfc)) {
      return true;
    }
  }
  return false;
}

function isSuggestionIgnored(insideLower, phraseLower, pairKey) {
  if (ignoredSynonymKeys.has(pairKey)) return true;
  if (ignoredSynonymKeys.has(`ACR:${insideLower}`)) return true;
  if (ignoredSynonymKeys.has(`PHR:${phraseLower}`)) return true;
  return false;
}

function purgeIgnoredAndDuplicatePendingSuggestions() {
  const seenAcronyms = new Set();
  const seenPairs = new Set();
  const cleanedList = [];

  for (const item of pendingSynonymSuggestions) {
    const w0 = toVietnameseLowerNFC((item.words?.[0] || "").trim());
    const w1 = toVietnameseLowerNFC((item.words?.[1] || "").trim());
    if (!w0 || !w1) continue;

    const pKey = item.pairKey || [w0, w1].sort().join("__");
    const acrKey = item.acronymKey || w0;

    if (isSuggestionIgnored(acrKey, w1, pKey)) continue;
    if (isPairOrAcronymAlreadyInDictionary(w0, w1)) continue;
    if (seenPairs.has(pKey) || seenAcronyms.has(acrKey)) continue;

    seenPairs.add(pKey);
    seenAcronyms.add(acrKey);
    item.pairKey = pKey;
    item.acronymKey = acrKey;
    cleanedList.push(item);
  }

  pendingSynonymSuggestions = cleanedList;
  safeSetLocal('pending_synonym_suggestions_v42', JSON.stringify(pendingSynonymSuggestions));
  updatePendingSynonymsBadgeUI();
}

function cleanPrecedingNounPhrase(rawPhrase, acronymInParens) {
  let tokens = (rawPhrase || "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "";

  const cleanAcronym = removeAccents(acronymInParens || "").replace(/[^a-z0-9]/gi, "").toLowerCase();

  if (cleanAcronym.length >= 2 && cleanAcronym.length <= 7 && /^[a-z]+$/.test(cleanAcronym) && tokens.length >= cleanAcronym.length) {
    const tailTokens = tokens.slice(-cleanAcronym.length);
    const tailInitials = tailTokens.map(tk => removeAccents(tk)[0] || "").join("").toLowerCase();
    if (tailInitials === cleanAcronym) {
      return tailTokens.join(" ");
    }
  }

  if (tokens.length > 5) {
    tokens = tokens.slice(-5);
  }
  while (
    tokens.length > 1 && 
    (VIETNAMESE_STOPWORDS_PREFIX.has(toVietnameseLowerNFC(tokens[0].replace(/[.,:;!?-]/g, ""))) || tokens[0].length <= 1)
  ) {
    tokens.shift();
  }

  if (tokens.some(tk => /^[b-df-hj-np-tv-z]$/i.test(removeAccents(tk)))) {
    return "";
  }

  const result = tokens.join(" ").replace(/^[.,:;!?/-]+|[.,:;!?/-]+$/g, "").trim();
  return result;
}

export function discoverSynonymSuggestionsFromText(rawText, sourceLabel = "Tài liệu") {
  if (!isAdmin() || !rawText || rawText.length < 10) return 0;
  let addedCount = 0;

  const parenRegex = /([A-ZÀ-Ỹa-zà-ỹ][A-ZÀ-Ỹa-zà-ỹ0-9/-]*(?:\s+[A-ZÀ-Ỹa-zà-ỹ0-9/-]+){1,5})\s*\(\s*([A-ZĐ][A-ZĐ0-9/-]{1,10}|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\s*\)/g;

  let m;
  let safety = 0;
  while ((m = parenRegex.exec(rawText)) !== null) {
    if (++safety > 400) break;
    const rawBefore = (m[1] || "").trim();
    const rawInside = (m[2] || "").trim();

    if (!rawBefore || !rawInside) continue;
    if (/^\d+$/.test(rawInside) || rawInside.length < 2 || rawInside.length > 28) continue;

    const insideLower = toVietnameseLowerNFC(rawInside);
    if (IGNORED_PARENTHETICAL_NOISE.has(insideLower)) continue;
    if (/^(trang|phần|mục|điều|khoản|hình|bảng|số|ngày|năm)\b/i.test(insideLower)) continue;

    const cleanPhrase = cleanPrecedingNounPhrase(rawBefore, rawInside);
    if (!cleanPhrase || cleanPhrase.length < 4 || cleanPhrase.split(/\s+/).length < 2) continue;

    const phraseLower = toVietnameseLowerNFC(cleanPhrase);
    if (phraseLower === insideLower) continue;

    if (isPairOrAcronymAlreadyInDictionary(cleanPhrase, rawInside)) continue;

    const pairKey = [phraseLower, insideLower].sort().join("__");
    if (isSuggestionIgnored(insideLower, phraseLower, pairKey)) continue;
    if (pendingSynonymSuggestions.some(p => p.pairKey === pairKey || p.acronymKey === insideLower)) continue;

    pendingSynonymSuggestions.unshift({
      id: "sug_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      pairKey,
      acronymKey: insideLower,
      words: [insideLower, phraseLower],
      source: sourceLabel
    });
    addedCount++;
    if (pendingSynonymSuggestions.length > 40) {
      pendingSynonymSuggestions = pendingSynonymSuggestions.slice(0, 40);
    }
  }

  if (addedCount > 0) {
    safeSetLocal('pending_synonym_suggestions_v42', JSON.stringify(pendingSynonymSuggestions));
    updatePendingSynonymsBadgeUI();
  }
  return addedCount;
}

export function updatePendingSynonymsBadgeUI() {
  const headerBadge = document.getElementById('pendingSynonymsBadge');
  const modalBadge = document.getElementById('modalPendingSynonymsCount');
  const count = pendingSynonymSuggestions.length;

  if (headerBadge) {
    headerBadge.textContent = `${count} gợi ý`;
    if (count > 0 && isAdmin()) {
      headerBadge.classList.remove('hidden');
    } else {
      headerBadge.classList.add('hidden');
    }
  }
  if (modalBadge) {
    modalBadge.textContent = `${count}`;
  }
}

export function renderPendingSynonymsQueueModal() {
  const container = document.getElementById('pendingSynonymsListContainer');
  if (!container) return;
  updatePendingSynonymsBadgeUI();

  if (pendingSynonymSuggestions.length === 0) {
    container.innerHTML = `
      <div class="text-[11px] text-amber-800/80 italic bg-white/70 border border-amber-200/80 rounded-lg px-3 py-2.5 text-center">
        Hiện chưa có gợi ý từ đồng nghĩa mới nào chờ duyệt. Những gợi ý bạn đã bấm "Bỏ qua" đã được hệ thống ghi nhớ vĩnh viễn để không làm phiền lại.
      </div>`;
    return;
  }

  container.innerHTML = pendingSynonymSuggestions.map(item => {
    const defaultVal = (item.words || []).join(", ");
    return `
      <div class="bg-white border border-amber-300 rounded-lg p-2.5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex-1 min-w-0 space-y-1">
          <div class="flex items-center gap-1.5 text-[10px] text-slate-500 font-semibold">
            <span class="text-amber-700 font-bold">✨ Nguồn phát hiện:</span>
            <span class="truncate">${escapeHtml(item.source || 'Tài liệu')}</span>
          </div>
          <input type="text" id="pending-syn-input-${item.id}" value="${escapeHtml(defaultVal)}" class="w-full border border-slate-300 focus:border-[#A51C30] focus:ring-1 focus:ring-rose-200 rounded-md px-2.5 py-1 text-xs font-bold text-slate-800 bg-amber-50/30 outline-none" title="Bạn có thể chỉnh sửa trực tiếp các từ tại đây trước khi bấm Duyệt">
        </div>
        <div class="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
          <button type="button" onclick="window.approvePendingSynonym('${item.id}')" class="h-7 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-[11px] shadow-2xs transition cursor-pointer flex items-center gap-1" title="Duyệt và thêm vào Từ điển chính thức">
            <span>✅ Duyệt & Lưu</span>
          </button>
          <button type="button" onclick="window.dismissPendingSynonym('${item.id}')" class="h-7 px-2.5 rounded-md bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 font-bold text-[11px] transition cursor-pointer" title="Bỏ qua và ghi nhớ không hỏi lại từ này nữa">
            <span>✕ Bỏ qua</span>
          </button>
        </div>
      </div>`;
  }).join('');
}

window.approvePendingSynonym = async (sugId) => {
  if (!isAdmin()) return;
  const idx = pendingSynonymSuggestions.findIndex(x => x.id === sugId);
  if (idx === -1) return;

  const targetItem = pendingSynonymSuggestions[idx];
  const inputEl = document.getElementById(`pending-syn-input-${sugId}`);
  const rawEdited = inputEl ? inputEl.value.trim() : (targetItem.words || []).join(", ");
  const cleanWords = [...new Set(rawEdited.split(/[,;]+/).map(w => cleanAndNormalizeVietnameseText(w.trim())).filter(Boolean))];

  if (cleanWords.length < 2) {
    alert("Vui lòng giữ lại ít nhất 2 từ đồng nghĩa (cách nhau bằng dấu phẩy) trước khi duyệt!");
    inputEl?.focus();
    return;
  }

  let mergedIntoExisting = false;
  for (const group of state.customSynonyms) {
    const existingLower = (group.words || []).map(w => toVietnameseLowerNFC(w.trim()));
    const hasOverlap = cleanWords.some(cw => existingLower.includes(toVietnameseLowerNFC(cw)));
    if (hasOverlap) {
      const combinedSet = new Set(group.words);
      cleanWords.forEach(cw => {
        if (!existingLower.includes(toVietnameseLowerNFC(cw))) {
          combinedSet.add(cw);
        }
      });
      group.words = Array.from(combinedSet);
      mergedIntoExisting = true;
      break;
    }
  }

  if (!mergedIntoExisting) {
    state.customSynonyms.unshift({
      id: "syn_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      words: cleanWords
    });
  }

  const approvedAcr = targetItem.acronymKey || toVietnameseLowerNFC(cleanWords[0]);
  if (targetItem.pairKey) ignoredSynonymKeys.add(targetItem.pairKey);
  if (approvedAcr) ignoredSynonymKeys.add(`ACR:${approvedAcr}`);
  safeSetLocal('ignored_synonym_keys_v42', JSON.stringify(Array.from(ignoredSynonymKeys)));

  pendingSynonymSuggestions = pendingSynonymSuggestions.filter(x => x.id !== sugId && x.acronymKey !== approvedAcr);
  safeSetLocal('pending_synonym_suggestions_v42', JSON.stringify(pendingSynonymSuggestions));
  updateCustomSynonyms(state.customSynonyms);

  renderPendingSynonymsQueueModal();
  window.renderSynonymsListModal();
  await syncSynonymsToCloud();
  performSearch();
};

window.dismissPendingSynonym = async (sugId) => {
  if (!isAdmin()) return;
  const idx = pendingSynonymSuggestions.findIndex(x => x.id === sugId);
  if (idx === -1) return;

  const item = pendingSynonymSuggestions[idx];
  const w0 = toVietnameseLowerNFC((item.words?.[0] || "").trim());
  const w1 = toVietnameseLowerNFC((item.words?.[1] || "").trim());
  const acrKey = item.acronymKey || w0;
  const pKey = item.pairKey || [w0, w1].sort().join("__");

  if (pKey) ignoredSynonymKeys.add(pKey);
  if (acrKey) ignoredSynonymKeys.add(`ACR:${acrKey}`);
  if (w1) ignoredSynonymKeys.add(`PHR:${w1}`);
  safeSetLocal('ignored_synonym_keys_v42', JSON.stringify(Array.from(ignoredSynonymKeys)));

  pendingSynonymSuggestions = pendingSynonymSuggestions.filter(x => {
    if (x.id === sugId) return false;
    const xW0 = toVietnameseLowerNFC((x.words?.[0] || "").trim());
    if (acrKey && (x.acronymKey === acrKey || xW0 === acrKey)) return false;
    return true;
  });

  safeSetLocal('pending_synonym_suggestions_v42', JSON.stringify(pendingSynonymSuggestions));
  renderPendingSynonymsQueueModal();
  await syncSynonymsToCloud();
};

window.scanAllDocsForSynonymSuggestions = (showAlertIfNone = false) => {
  if (!isAdmin()) return;
  purgeIgnoredAndDuplicatePendingSuggestions();
  let totalFound = 0;
  state.allDocuments.forEach(d => {
    if (d.content) {
      totalFound += discoverSynonymSuggestionsFromText(d.content, `Bài: ${d.title}`);
    }
  });
  renderPendingSynonymsQueueModal();
  if (showAlertIfNone) {
    if (totalFound > 0) {
      alert(`✨ Đã phát hiện thêm ${totalFound} cặp từ đồng nghĩa mới từ kho tài liệu!`);
    } else if (pendingSynonymSuggestions.length > 0) {
      alert(`Đã quét xong kho tài liệu. Hiện đang có ${pendingSynonymSuggestions.length} gợi ý chờ bạn duyệt.`);
    } else {
      alert("Đã quét xong kho tài liệu! Không có từ mới nào ngoài các từ đã có trong Từ điển và các từ bạn đã bấm Bỏ qua.");
    }
  }
};

// ============================================================================
// 5. QUẢN LÝ TỪ ĐIỂN ĐỒNG NGHĨA CHÍNH THỨC
// ============================================================================
async function syncSynonymsToCloud() {
  if (!isAdmin()) return;
  try {
    await setDoc(synonymConfigDocRef, {
      synonyms: state.customSynonyms,
      ignoredKeys: Array.from(ignoredSynonymKeys),
      updatedAt: Date.now()
    }, { merge: true });
  } catch (e) {
    console.error("Lỗi đồng bộ từ điển lên Firebase:", e);
  }
}

window.openSynonymsModal = () => {
  if (!isAdmin()) return;
  const modal = document.getElementById('synonymsModal');
  const searchInp = document.getElementById('synonymSearchInput');
  const addInp = document.getElementById('synonymInputWords');
  if (searchInp) searchInp.value = "";
  if (addInp) addInp.value = "";
  purgeIgnoredAndDuplicatePendingSuggestions();
  renderPendingSynonymsQueueModal();
  window.renderSynonymsListModal();
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
};

window.closeSynonymsModal = () => {
  const modal = document.getElementById('synonymsModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
};

window.renderSynonymsListModal = () => {
  const container = document.getElementById('synonymsListContainer');
  const searchInp = document.getElementById('synonymSearchInput');
  const footerCount = document.getElementById('synonymsFooterCount');
  if (!container) return;

  const list = Array.isArray(state.customSynonyms) ? state.customSynonyms : [];
  if (footerCount) {
    footerCount.textContent = `Tổng cộng: ${list.length} nhóm từ đồng nghĩa chuyên ngành`;
  }

  const filterRaw = (searchInp?.value || "").trim();
  const filterNfc = toVietnameseLowerNFC(filterRaw);
  const filterAscii = removeAccents(filterRaw);

  const filteredList = list.filter(group => {
    if (!filterRaw) return true;
    const words = Array.isArray(group.words) ? group.words : [];
    return words.some(w => toVietnameseLowerNFC(w).includes(filterNfc) || removeAccents(w).includes(filterAscii));
  });

  if (filteredList.length === 0) {
    container.innerHTML = `<div class="text-xs text-slate-400 italic text-center py-10 bg-white rounded-xl border border-slate-200">Không tìm thấy nhóm từ đồng nghĩa nào phù hợp.</div>`;
    return;
  }

  container.innerHTML = filteredList.map((group, idx) => {
    const words = Array.isArray(group.words) ? group.words : [];
    const pillsHtml = words.map((w, wIdx) => {
      const isPrimary = (wIdx === 0);
      const pillCls = isPrimary
        ? "bg-rose-50 text-[#A51C30] border-rose-200 font-extrabold"
        : "bg-slate-100 text-slate-700 border-slate-200 font-semibold";
      return `<span class="inline-flex items-center px-2.5 py-1 rounded-md text-xs border ${pillCls}">${escapeHtml(w)}</span>`;
    }).join(`<span class="text-slate-300 font-bold text-xs select-none">⟷</span>`);

    return `
      <div class="bg-white border border-slate-200 hover:border-[#A51C30]/50 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs transition">
        <div class="flex items-center gap-2 flex-wrap min-w-0 flex-1">
          <span class="text-[11px] font-extrabold text-slate-400 w-7 shrink-0">#${idx + 1}</span>
          <div class="flex items-center gap-1.5 flex-wrap flex-1">${pillsHtml}</div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
          <button type="button" onclick="window.editSynonymGroup('${group.id}')" class="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-amber-50 text-slate-700 hover:text-amber-800 border border-slate-200 text-xs font-bold transition cursor-pointer" title="Chỉnh sửa nhóm từ này">✏️ Sửa</button>
          <button type="button" onclick="window.deleteSynonymGroup('${group.id}')" class="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-700 border border-slate-200 text-xs font-bold transition cursor-pointer" title="Xóa nhóm từ này">✕</button>
        </div>
      </div>`;
  }).join('');
};

window.addSynonymGroupSubmit = async () => {
  if (!isAdmin()) return;
  const inp = document.getElementById('synonymInputWords');
  if (!inp) return;

  const raw = inp.value.trim();
  if (!raw) {
    alert("Vui lòng nhập các từ đồng nghĩa cách nhau bằng dấu phẩy (ví dụ: upgrade, nâng hạng)!");
    inp.focus();
    return;
  }

  const words = raw.split(/[,;]+/).map(w => cleanAndNormalizeVietnameseText(w.trim())).filter(Boolean);
  const uniqueWords = [...new Set(words)];

  if (uniqueWords.length < 2) {
    alert("Một nhóm từ đồng nghĩa cần có ít nhất 2 từ trở lên (cách nhau bằng dấu phẩy)!");
    inp.focus();
    return;
  }

  const newGroup = {
    id: "syn_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    words: uniqueWords
  };

  state.customSynonyms.unshift(newGroup);
  updateCustomSynonyms(state.customSynonyms);
  inp.value = "";

  window.renderSynonymsListModal();
  await syncSynonymsToCloud();
  performSearch();
};

const synInputEl = document.getElementById('synonymInputWords');
if (synInputEl) {
  synInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      window.addSynonymGroupSubmit();
    }
  });
}

window.editSynonymGroup = async (groupId) => {
  if (!isAdmin()) return;
  const group = (state.customSynonyms || []).find(g => g.id === groupId);
  if (!group) return;

  const currentStr = (group.words || []).join(", ");
  const editedRaw = prompt("✏️ Chỉnh sửa các từ đồng nghĩa trong nhóm (cách nhau bằng dấu phẩy):", currentStr);
  if (editedRaw === null) return;

  const words = editedRaw.split(/[,;]+/).map(w => cleanAndNormalizeVietnameseText(w.trim())).filter(Boolean);
  const uniqueWords = [...new Set(words)];

  if (uniqueWords.length < 2) {
    alert("Một nhóm từ đồng nghĩa cần có ít nhất 2 từ trở lên!");
    return;
  }

  group.words = uniqueWords;
  updateCustomSynonyms(state.customSynonyms);
  window.renderSynonymsListModal();
  await syncSynonymsToCloud();
  performSearch();
};

window.deleteSynonymGroup = async (groupId) => {
  if (!isAdmin()) return;
  const group = (state.customSynonyms || []).find(g => g.id === groupId);
  if (!group) return;

  if (!confirm(`Bạn có chắc muốn xóa nhóm từ đồng nghĩa: "${(group.words || []).join(' ⟷ ')}" không?`)) return;

  state.customSynonyms = state.customSynonyms.filter(g => g.id !== groupId);
  updateCustomSynonyms(state.customSynonyms);
  window.renderSynonymsListModal();
  await syncSynonymsToCloud();
  performSearch();
};

window.resetToDefaultSynonyms = async () => {
  if (!isAdmin()) return;
  if (!confirm("Bạn có muốn khôi phục đầy đủ 80 nhóm từ điển chuẩn ngành Hàng không (và giữ lại các nhóm từ bạn đã tự thêm) không?")) return;

  const existingCustomGroups = (state.customSynonyms || []).filter(g => !String(g.id).startsWith("syn_") || parseInt(String(g.id).replace("syn_", ""), 10) > 100);
  const merged = [...existingCustomGroups, ...JSON.parse(JSON.stringify(DEFAULT_AVIATION_SYNONYMS))];

  updateCustomSynonyms(merged);
  window.renderSynonymsListModal();
  await syncSynonymsToCloud();
  performSearch();
};

// ============================================================================
// 6. TÍNH NĂNG "✂️ TẠO BẢN TRÍCH" (TỰ ĐỘNG GẮN NGOẶC KÉP TRÍCH "...")
// ============================================================================
function uint8ArrayToBase64DataUrl(uint8Bytes, mimeType = "application/pdf") {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < uint8Bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, uint8Bytes.subarray(i, i + chunkSize));
  }
  return `data:${mimeType};base64,${window.btoa(binary)}`;
}

function renderExtractQuickPagesPills() {
  const container = document.getElementById('extractQuickPagesPills');
  const pagesInp = document.getElementById('extractPagesInput');
  if (!container) return;

  const sortedSelected = Array.from(extractSelectedPagesSet).sort((a, b) => a - b);
  if (pagesInp) {
    pagesInp.value = sortedSelected.join(", ");
  }

  const minShow = Math.max(1, extractAnchorPage - 3);
  const maxShow = Math.min(extractTotalPages, extractAnchorPage + 3);
  const pagesToShow = new Set();
  for (let p = minShow; p <= maxShow; p++) pagesToShow.add(p);
  sortedSelected.forEach(p => pagesToShow.add(p));

  const sortedShow = Array.from(pagesToShow).sort((a, b) => a - b);

  container.innerHTML = sortedShow.map(p => {
    const isSel = extractSelectedPagesSet.has(p);
    const isAnchor = (p === extractAnchorPage);
    const btnCls = isSel
      ? "bg-[#A51C30] text-white font-extrabold border-[#A51C30] shadow-xs"
      : "bg-white text-slate-700 hover:bg-slate-100 border-slate-300 font-semibold";
    return `
      <button type="button" onclick="window.toggleExtractQuickPage(${p})" class="px-2.5 py-1 rounded-lg border text-xs transition cursor-pointer select-none ${btnCls}">
        <span>${isSel ? '✓ ' : '+ '}Trang ${p}${isAnchor ? ' (Đang xem)' : ''}</span>
      </button>`;
  }).join('');
}

window.toggleExtractQuickPage = async (pageNum) => {
  const p = parseInt(pageNum, 10);
  if (isNaN(p) || p < 1 || p > extractTotalPages) return;

  if (extractSelectedPagesSet.has(p)) {
    if (extractSelectedPagesSet.size <= 1) {
      alert("Cần chọn ít nhất 1 trang để tạo bản trích!");
      return;
    }
    extractSelectedPagesSet.delete(p);
  } else {
    extractSelectedPagesSet.add(p);
  }

  renderExtractQuickPagesPills();
  await rebuildExtractedPdfAndTextInQueue();
};

window.applyCustomExtractPagesInput = async () => {
  const inp = document.getElementById('extractPagesInput');
  if (!inp) return;
  const raw = inp.value.trim();
  const parsedPages = new Set();

  raw.split(/[,;]+/).forEach(part => {
    const piece = part.trim();
    const rangeMatch = piece.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const s = Math.max(1, parseInt(rangeMatch[1], 10));
      const e = Math.min(extractTotalPages, parseInt(rangeMatch[2], 10));
      for (let p = Math.min(s, e); p <= Math.max(s, e); p++) {
        if (p >= 1 && p <= extractTotalPages) parsedPages.add(p);
      }
    } else {
      const num = parseInt(piece, 10);
      if (!isNaN(num) && num >= 1 && num <= extractTotalPages) {
        parsedPages.add(num);
      }
    }
  });

  if (parsedPages.size === 0) {
    alert(`Vui lòng nhập số trang hợp lệ từ 1 đến ${extractTotalPages}!`);
    return;
  }

  extractSelectedPagesSet = parsedPages;
  renderExtractQuickPagesPills();
  await rebuildExtractedPdfAndTextInQueue();
};

async function rebuildExtractedPdfAndTextInQueue() {
  if (!isExtractModeActive || !extractSourceDoc) return;
  const sortedPages = Array.from(extractSelectedPagesSet).sort((a, b) => a - b);
  if (sortedPages.length === 0) return;

  const mySession = state.activeUploadSessionId;
  const pageRangeStr = sortedPages.length === 1 
    ? `Trang_${sortedPages[0]}` 
    : `Trang_${sortedPages[0]}-${sortedPages[sortedPages.length - 1]}`;
  const cleanSrcName = (extractSourceFile?.fileName || extractSourceDoc.title || "Tai_lieu").replace(/\.pdf$/i, "");
  const extractedFileName = `Trich_${cleanSrcName}_${pageRangeStr}.pdf`;

  const sourcePages = extractSourceDoc.indexedPages || [];
  const extractedTextBlocks = [];

  sortedPages.forEach((origPageNum, newIdx) => {
    const newPageNum = newIdx + 1;
    const matchedP = sourcePages.find(p => 
      !p.isNote && p.pageNum === origPageNum && (!extractSourceFile || !p.fileName || p.fileName === extractSourceFile.fileName)
    ) || sourcePages.find(p => !p.isNote && p.pageNum === origPageNum);

    if (matchedP && matchedP.rawText && matchedP.rawText.trim()) {
      extractedTextBlocks.push(`[Trang ${newPageNum}]\n${matchedP.rawText.trim()}`);
    } else if (sourcePages.length === 1 && sourcePages[0].rawText) {
      extractedTextBlocks.push(`[Trang ${newPageNum}]\n${sourcePages[0].rawText.trim()}`);
    }
  });

  const combinedExtractedText = extractedTextBlocks.join("\n\n").trim();

  const queueItem = {
    fileId: "f_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    name: extractedFileName,
    size: 0,
    type: "PDF",
    base64Full: "",
    extractedText: combinedExtractedText,
    status: "processing",
    statusMsg: `Đang trích trang (${sortedPages.join(", ")})...`
  };

  state.uploadFilesQueue = [queueItem];
  renderUploadQueueUI();

  try {
    const decoded = await fetchAttachedFileBinary(extractSourceDoc, extractSourceFile?.fileId);
    if (mySession !== state.activeUploadSessionId) return;

    if (decoded && decoded.bytes && window.PDFLib) {
      const srcPdfDoc = await window.PDFLib.PDFDocument.load(decoded.bytes.slice(0), { ignoreEncryption: true });
      const newPdfDoc = await window.PDFLib.PDFDocument.create();
      const totalPdfPages = srcPdfDoc.getPageCount();

      const zeroBasedIndices = sortedPages
        .map(p => p - 1)
        .filter(idx => idx >= 0 && idx < totalPdfPages);

      if (zeroBasedIndices.length > 0) {
        const copiedPages = await newPdfDoc.copyPages(srcPdfDoc, zeroBasedIndices);
        copiedPages.forEach(page => newPdfDoc.addPage(page));
        const newPdfBytes = await newPdfDoc.save();

        queueItem.size = newPdfBytes.byteLength;
        queueItem.base64Full = uint8ArrayToBase64DataUrl(newPdfBytes, "application/pdf");
      }
    }

    queueItem.status = "done";
    queueItem.statusMsg = `Đã trích ${sortedPages.length} trang (${sortedPages.join(", ")})`;
  } catch (err) {
    console.error("Lỗi khi cắt trang PDF:", err);
    queueItem.status = "done";
    queueItem.statusMsg = "Đã lấy văn bản trang trích";
  }

  renderUploadQueueUI();
}

// Mở cửa sổ Tạo bản trích: TỰ ĐỘNG GẮN NGOẶC KÉP TRÍCH "..."
window.openCreateExtractModalFromViewer = async () => {
  if (!isAdmin()) return;
  const curDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!curDoc) return;

  const curFile = state.activeViewerFileItem || pdfState.activeViewerFileItem || (curDoc.filesList?.[0] || null);
  const curPage = parseInt(pdfState.activePdfPage || 1, 10);
  const totalPages = pdfState.activePdfInstance?.numPages || (curDoc.indexedPages?.length || 1);

  state.uploadSessionCounter++;
  state.activeUploadSessionId = state.uploadSessionCounter;
  state.saveAbortRequested = true;
  resetUploadFormFields();

  isExtractModeActive = true;
  extractSourceDoc = curDoc;
  extractSourceFile = curFile;
  extractAnchorPage = Math.max(1, Math.min(curPage, totalPages));
  extractTotalPages = Math.max(1, totalPages);
  extractSelectedPagesSet = new Set([extractAnchorPage]);

  const extractSec = document.getElementById('extractModeSection');
  const normalTitleSec = document.getElementById('normalTitleSection');
  const mainHeading = document.getElementById('uploadModalMainHeading');
  const subHeading = document.getElementById('uploadModalSubHeading');
  const badgeEl = document.getElementById('extractSourceDocBadge');
  const mainTitleInp = document.getElementById('extractMainTitleInput');
  const subTitleInp = document.getElementById('extractSubTitleInput');

  if (extractSec) extractSec.classList.remove('hidden');
  if (normalTitleSec) normalTitleSec.classList.add('hidden');
  if (mainHeading) mainHeading.textContent = `✂️ Tạo Bản trích từ: "${curDoc.title}"`;
  if (subHeading) subHeading.textContent = "Kế thừa toàn bộ Hộp khoanh và Ghi chú trang tương ứng thành 1 tài liệu độc lập";
  if (saveBtn) saveBtn.textContent = "Lưu bản trích độc lập";
  if (badgeEl) badgeEl.textContent = `Gốc: ${curDoc.title} (${extractTotalPages} trang) • Đang xem: Trang ${extractAnchorPage}`;

  // ĐỊNH DẠNG TỰA ĐỀ CHÍNH CHUẨN CÓ DẤU NGOẶC KÉP: Trích "[Tên tài liệu gốc]"
  if (mainTitleInp) mainTitleInp.value = `Trích "${curDoc.title}"`;
  if (subTitleInp) subTitleInp.value = "";

  if (!state.customTags.includes("Bản trích")) {
    state.customTags.unshift("Bản trích");
    updateCustomTags(state.customTags);
    try {
      await setDoc(tagConfigDocRef, { tags: state.customTags, updatedAt: Date.now() }, { merge: true });
    } catch (e) {}
    renderTagFilterPills();
  }

  const parentTags = getDocEffectiveTags(curDoc).filter(t => t !== "Tài liệu chung");
  selectedUploadTags = new Set(["Bản trích", ...parentTags]);
  renderUploadTagsSelector();
  renderExtractQuickPagesPills();

  const m = document.getElementById('uploadModal');
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }

  setTimeout(() => subTitleInp?.focus(), 120);
  await rebuildExtractedPdfAndTextInQueue();
};

// 7. Phân tích tiêu đề trang và phân giải nội dung tệp
function parsePageOrFileHeader(headerLine) {
  const line = (headerLine || "").trim();
  if (/^\[Ghi chú văn bản\]/i.test(line)) {
    return { isNote: true, fileName: "Ghi chú văn bản", fileType: "TXT", pageNum: 1, sheetName: "", label: "Ghi chú văn bản", displayLabel: "Ghi chú văn bản" };
  }
  
  const fileMatch = line.match(/^\[Tệp:\s*(.+?)(?:\s+-\s+(Trang\s*(\d+)|Sheet:\s*([^\]]+)))?\s*\]/i);
  if (fileMatch) {
    const fileName = (fileMatch[1] || "").trim();
    const ext = fileName.split('.').pop().toUpperCase();
    let pageNum = 1, sheetName = "";
    if (fileMatch[3]) pageNum = parseInt(fileMatch[3], 10);
    if (fileMatch[4]) sheetName = fileMatch[4].trim();
    const label = sheetName ? `Sheet: ${sheetName}` : (fileMatch[3] ? `Trang ${pageNum}` : fileName);
    return { isNote: false, fileName, fileType: ext, pageNum, sheetName, label, displayLabel: `${fileName} • ${label}` };
  }

  const legMatch = line.match(/^\[(Trang (\d+)|Sheet: ([^\]]+))\]/i);
  if (legMatch) {
    const pageNum = legMatch[2] ? parseInt(legMatch[2], 10) : 1;
    const sheetName = legMatch[3] ? legMatch[3].trim() : "";
    return { isNote: false, fileName: "", fileType: "PDF", pageNum, sheetName, label: legMatch[1], displayLabel: legMatch[1] };
  }
  return { isNote: false, fileName: "", fileType: "TEXT", pageNum: 1, sheetName: "", label: "Trang 1", displayLabel: "Trang 1" };
}

export function buildPreIndexedPages(fullText) {
  const text = cleanAndNormalizeVietnameseText(fullText || "");
  const headerRegex = /\[(Ghi chú văn bản|Tệp:[^\]]+|Trang \d+|Sheet:[^\]]+)\]/gi;
  const matchesAll = [...text.matchAll(headerRegex)];

  if (matchesAll.length === 0) {
    const nfcLower = toVietnameseLowerNFC(text);
    return [{
      pageLabel: "Trang 1", displayLabel: "Trang 1", pageNum: 1, sheetName: "", fileName: "", fileType: "TEXT", isNote: false,
      rawText: text, nfcLowerText: nfcLower, asciiLowerText: removeAccents(text), length: Math.max(1, nfcLower.length)
    }];
  }

  const pageBlocks = [];
  let lastIdx = 0, lastMeta = { pageLabel: "Trang 1", displayLabel: "Trang 1", pageNum: 1, sheetName: "", fileName: "", fileType: "TEXT", isNote: false };

  matchesAll.forEach((m) => {
    if (m.index > lastIdx) {
      const chunk = text.substring(lastIdx, m.index);
      if (chunk.trim()) {
        const nfcLower = toVietnameseLowerNFC(chunk);
        pageBlocks.push({
          pageLabel: lastMeta.label, displayLabel: lastMeta.displayLabel, pageNum: lastMeta.pageNum, sheetName: lastMeta.sheetName,
          fileName: lastMeta.fileName, fileType: lastMeta.fileType, isNote: lastMeta.isNote,
          rawText: chunk, nfcLowerText: nfcLower, asciiLowerText: removeAccents(chunk), length: Math.max(1, nfcLower.length)
        });
      }
    }
    lastMeta = parsePageOrFileHeader(m[0]);
    lastIdx = m.index + m[0].length;
  });

  const finalChunk = text.substring(lastIdx);
  if (finalChunk.trim() || pageBlocks.length === 0) {
    const nfcLower = toVietnameseLowerNFC(finalChunk);
    pageBlocks.push({
      pageLabel: lastMeta.label, displayLabel: lastMeta.displayLabel, pageNum: lastMeta.pageNum, sheetName: lastMeta.sheetName,
      fileName: lastMeta.fileName, fileType: lastMeta.fileType, isNote: lastMeta.isNote,
      rawText: finalChunk, nfcLowerText: nfcLower, asciiLowerText: removeAccents(finalChunk), length: Math.max(1, nfcLower.length)
    });
  }
  return pageBlocks;
}

// 8. BỘ KIỂM TRA SỨC KHỎE DỮ LIỆU TỰ ĐỘNG
export function runStartupDataHealthCheck() {
  if (!isAdmin() || !errorBox) return;

  const docsMissingText = state.allDocuments.filter(d => {
    const hasAttachedFiles = Array.isArray(d.filesList) && d.filesList.length > 0;
    const textLen = (d.content || "").replace(/\[(Ghi chú văn bản|Tệp:[^\]]+|Trang \d+|Sheet:[^\]]+)\]/gi, "").trim().length;
    return hasAttachedFiles && textLen === 0;
  });

  const docsMultiFilesNeedReview = state.allDocuments.filter(d => {
    const fList = d.filesList || [];
    if (fList.length <= 1) return false;
    const text = d.content || "";
    const hasPerFileTags = /\[Tệp:/i.test(text);
    return !hasPerFileTags && text.length > 50;
  });

  if (docsMissingText.length === 0 && docsMultiFilesNeedReview.length === 0) {
    errorBox.classList.add('hidden');
    return;
  }

  errorBox.className = "bg-amber-50 border-2 border-amber-400 text-amber-950 p-3.5 sm:p-4 rounded-xl text-xs space-y-3 shadow-sm";
  errorBox.classList.remove('hidden');

  let warningHtml = `
    <div class="flex items-start justify-between gap-2 border-b border-amber-200 pb-2">
      <div class="space-y-1">
        <div class="font-extrabold text-xs sm:text-sm text-amber-900 flex items-center gap-1.5">
          <span>🛡️ LÁ CHẮN BẢO VỆ DỮ LIỆU & RÀ SOÁT TÀI LIỆU</span>
        </div>
        <p class="text-[11px] text-amber-800 leading-relaxed">
          Tệp gốc trên đám mây luôn an toàn 100%. Dưới đây là các tài liệu bạn có thể xem lại khi rảnh:
        </p>
      </div>
      <button type="button" onclick="document.getElementById('errorBox').classList.add('hidden')" class="text-amber-700 hover:text-amber-950 font-bold text-base px-1.5 cursor-pointer" title="Ẩn cảnh báo này">&times;</button>
    </div>`;

  if (docsMissingText.length > 0) {
    warningHtml += `
      <div class="space-y-1.5">
        <div class="font-bold text-rose-800 text-[11px]">⚠️ ${docsMissingText.length} bài đăng có tệp gốc nhưng chưa có chữ tra cứu (0 ký tự):</div>
        ${docsMissingText.map(d => `
          <div class="flex flex-wrap items-center justify-between gap-2 bg-white/90 border border-amber-300 px-3 py-1.5 rounded-lg">
            <span class="font-bold text-slate-800 truncate max-w-sm sm:max-w-md">📄 ${escapeHtml(d.title)}</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" onclick="window.openEditPostModal('${d.id}')" class="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-bold text-[10px] cursor-pointer">🔄 Mở & Nhập chữ</button>
            </div>
          </div>
        `).join('')}
      </div>`;
  }

  if (docsMultiFilesNeedReview.length > 0) {
    warningHtml += `
      <div class="space-y-1.5 pt-1">
        <div class="font-bold text-amber-900 text-[11px]">📋 ${docsMultiFilesNeedReview.length} bài đăng cũ có nhiều tệp đang gom chung văn bản:</div>
        <p class="text-[10px] text-slate-600 italic">Dữ liệu vẫn tra cứu bình thường. Khi rảnh, bạn có thể bấm "✏️ Phân tách text" để chia đoạn văn cho từng tệp tương ứng.</p>
        ${docsMultiFilesNeedReview.map(d => `
          <div class="flex flex-wrap items-center justify-between gap-2 bg-white/90 border border-amber-300 px-3 py-1.5 rounded-lg">
            <span class="font-bold text-slate-800 truncate max-w-sm sm:max-w-md">📎 ${escapeHtml(d.title)} (${d.filesList.length} tệp)</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" onclick="window.openEditPostModal('${d.id}')" class="px-2.5 py-1 rounded bg-[#A51C30] hover:bg-[#801424] text-white font-bold text-[10px] cursor-pointer">✏️ Phân tách text từng tệp</button>
            </div>
          </div>
        `).join('')}
      </div>`;
  }

  errorBox.innerHTML = warningHtml;
}

// 9. Đồng bộ toàn bộ dữ liệu từ Firestore
export async function loadDocuments() {
  if (!auth.currentUser) return;
  if (statusBadge) statusBadge.textContent = "Đang đồng bộ..."; 
  if (errorBox) errorBox.classList.add('hidden');

  try {
    const [snapshotRes, tagSnapRes, synSnapRes] = await Promise.allSettled([
      getDocs(colRef), 
      getDoc(tagConfigDocRef),
      getDoc(synonymConfigDocRef)
    ]);

    if (snapshotRes.status === 'rejected') throw snapshotRes.reason;

    if (tagSnapRes.status === 'fulfilled' && tagSnapRes.value.exists()) {
      const cloudTags = tagSnapRes.value.data()?.tags;
      if (Array.isArray(cloudTags) && cloudTags.length > 0) {
        updateCustomTags(cloudTags);
      }
    }

    if (synSnapRes.status === 'fulfilled' && synSnapRes.value.exists()) {
      const synData = synSnapRes.value.data();
      const cloudSyns = synData?.synonyms;
      if (Array.isArray(cloudSyns) && cloudSyns.length > 0) {
        updateCustomSynonyms(cloudSyns);
      }
      const cloudIgnored = synData?.ignoredKeys;
      if (Array.isArray(cloudIgnored)) {
        cloudIgnored.forEach(k => ignoredSynonymKeys.add(k));
        safeSetLocal('ignored_synonym_keys_v42', JSON.stringify(Array.from(ignoredSynonymKeys)));
      }
    } else if (isAdmin()) {
      syncSynonymsToCloud();
    }

    purgeIgnoredAndDuplicatePendingSuggestions();

    const rawDocs = snapshotRes.value.docs.map(d => ({ id: d.id, ...d.data() })), groupedMap = new Map();
    rawDocs.forEach(item => {
      const cleanTitle = (item.title || "").replace(/\s*\(Phần \d+\/\d+\)$/i, "").trim();
      const partMatch = (item.title || "").match(/\(Phần (\d+)\/(\d+)\)$/i);
      const inferredPartIdx = item.partIndex !== undefined ? item.partIndex : (partMatch ? parseInt(partMatch[1], 10) - 1 : 0);
      const groupKey = item.docGroupId || `${cleanTitle}__${item.fileName || ''}__${item.createdAt || ''}`;
      
      const rawCategory = item.category || "Tài liệu chung";
      const docTags = Array.isArray(item.tags) && item.tags.length > 0
        ? item.tags
        : (item.tag ? [item.tag] : (rawCategory !== "Tài liệu chung" ? [rawCategory] : ["Tài liệu chung"]));

      if (!groupedMap.has(groupKey)) {
        let filesList = Array.isArray(item.filesList) ? item.filesList : [];
        if (filesList.length === 0 && (item.fileName || item.fileData || item.hasChunkedFile)) {
          filesList.push({
            fileId: 'file_legacy', fileName: item.fileName || "Tệp gốc", fileType: item.fileType || "PDF",
            fileSize: item.fileSize || 0, hasChunkedFile: Boolean(item.hasChunkedFile), fileData: item.fileData || null
          });
        }
        groupedMap.set(groupKey, {
          ...item, 
          title: cleanTitle, 
          category: docTags[0] || "Tài liệu chung",
          tag: docTags[0] || "Tài liệu chung",
          tags: docTags,
          textReviewed: Boolean(item.textReviewed), 
          textReviewedAt: item.textReviewedAt || null,
          allDocIds: [item.id], 
          parts: [{ index: inferredPartIdx, text: item.content || "" }], 
          filesList,
          annotations: Array.isArray(item.annotations) ? item.annotations : [],
          drawings: Array.isArray(item.drawings) ? item.drawings : []
        });
      } else {
        const ex = groupedMap.get(groupKey);
        ex.allDocIds.push(item.id); 
        ex.parts.push({ index: inferredPartIdx, text: item.content || "" });
        if (item.hasChunkedFile) ex.hasChunkedFile = true;
        if (item.fileData) ex.fileData = item.fileData;
        if (item.docGroupId) ex.docGroupId = item.docGroupId;
        if (item.tag) ex.tag = item.tag;
        if (Array.isArray(item.tags) && item.tags.length > 0) ex.tags = item.tags;
        if (item.indexVersion) ex.indexVersion = item.indexVersion;
        if (item.textReviewed) ex.textReviewed = true;
        if (item.textReviewedAt) ex.textReviewedAt = item.textReviewedAt;
        if (Array.isArray(item.filesList) && item.filesList.length > 0) ex.filesList = item.filesList;
        if (Array.isArray(item.annotations) && item.annotations.length > 0) ex.annotations = item.annotations;
        if (Array.isArray(item.drawings) && item.drawings.length > 0) ex.drawings = item.drawings;
      }
    });

    let sumLengths = 0, countPages = 0;
    const loadedDocs = Array.from(groupedMap.values()).map(group => {
      group.parts.sort((a, b) => a.index - b.index);
      group.content = cleanAndNormalizeVietnameseText(group.parts.map(p => p.text).join("\n"));
      group.nfcTitle = toVietnameseLowerNFC(group.title); 
      group.asciiTitle = removeAccents(group.title);
      group.indexedPages = buildPreIndexedPages(group.content);
      group.indexedPages.forEach(p => { sumLengths += p.length; countPages++; });

      (group.tags || [group.tag]).forEach(t => {
        if (t && t !== "Tài liệu chung" && !state.customTags.includes(t)) {
          state.customTags.push(t);
        }
      });
      return group;
    });

    state.totalPagesGlobal = Math.max(1, countPages);
    state.avgPageLengthGlobal = countPages > 0 ? (sumLengths / countPages) : 1200;
    loadedDocs.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    setAllDocuments(loadedDocs);

    updateCustomTags(state.customTags);

    if (totalDocsCountBadge) totalDocsCountBadge.textContent = `${state.allDocuments.length}`;
    if (statusBadge) {
      statusBadge.textContent = `Đã đồng bộ (${state.allDocuments.length} bài đăng)`;
      statusBadge.className = "hidden md:inline-flex items-center text-xs bg-emerald-950/80 text-emerald-300 px-3 py-1.5 rounded-full font-semibold border border-emerald-700/60";
    }

    renderFolderTree(); 
    renderTagFilterPills();
    performSearch();
    renderSearchHistoryDatalists();
    renderUploadTagsSelector();
    restoreViewerPositionOnRefresh();
    runStartupDataHealthCheck();

  } catch (err) {
    if (statusBadge) statusBadge.textContent = "Lỗi kết nối";
    if (errorBox) {
      errorBox.className = "bg-red-50 border border-red-200 text-red-800 p-4 rounded-xl text-xs space-y-1";
      errorBox.classList.remove('hidden');
      errorBox.innerHTML = `<p class="font-bold">Không thể kết nối dữ liệu: ${escapeHtml(err.message)}</p>`;
    }
  }
}

window.loadDocuments = loadDocuments;
if (reloadBtn) reloadBtn.addEventListener('click', loadDocuments);

function restoreViewerPositionOnRefresh() {
  try {
    let targetDocId = null, targetPage = 1, targetFile = null;
    const hash = window.location.hash || "";
    if (hash.includes('doc=')) {
      const params = new URLSearchParams(hash.replace(/^#/, ''));
      targetDocId = params.get('doc');
      targetPage = parseInt(params.get('page') || '1', 10);
      targetFile = params.get('file');
    } else {
      const savedState = safeGetLocal('viewer_last_state');
      if (savedState) {
        const parsed = JSON.parse(savedState);
        targetDocId = parsed.docId;
        targetPage = parsed.targetPageNum || 1;
        targetFile = parsed.targetFileId;
      }
    }

    if (targetDocId) {
      const found = state.allDocuments.find(d => d.id === targetDocId || d.docGroupId === targetDocId);
      if (found && window.openOriginalAtPage) {
        window.openOriginalAtPage(found.id, targetPage, targetFile);
      }
    }
  } catch (e) {}
}

// 10. Xử lý Đăng bài đa tệp & Hàng đợi tải lên
export function renderUploadQueueUI() {
  const sec = document.getElementById('selectedFilesSection');
  const listEl = document.getElementById('selectedFilesList');
  const countEl = document.getElementById('selectedFilesCount');
  const totalSizeBadge = document.getElementById('queueTotalSizeBadge');
  const footerSummary = document.getElementById('uploadSummaryFooter');
  const isSkipOcrActive = Boolean(skipFileOcrCheckbox?.checked);

  if (!sec || !listEl) return;
  if (state.uploadFilesQueue.length === 0) {
    sec.classList.add('hidden');
    if (footerSummary) footerSummary.textContent = "Chưa có tệp nào được đính kèm";
    return;
  }

  sec.classList.remove('hidden');
  if (countEl) countEl.textContent = `${state.uploadFilesQueue.length}`;
  let totalBytes = 0;
  state.uploadFilesQueue.forEach(f => { totalBytes += (f.size || 0); });
  if (totalSizeBadge) {
    totalSizeBadge.textContent = totalBytes > 1048576 ? `${(totalBytes / 1048576).toFixed(1)} MB` : `${Math.round(totalBytes / 1024)} KB`;
  }

  let anyProcessing = state.uploadFilesQueue.some(f => f.status === 'processing');
  if (saveBtn) {
    saveBtn.disabled = anyProcessing;
    if (anyProcessing) {
      saveBtn.textContent = "Đang xử lý tệp...";
    } else if (isExtractModeActive) {
      saveBtn.textContent = "Lưu bản trích độc lập";
    } else {
      saveBtn.textContent = state.editingPostDocId ? "Lưu thay đổi bài đăng" : "Lưu bài đăng";
    }
  }

  listEl.innerHTML = state.uploadFilesQueue.map((item, idx) => {
    const isDone = item.status === 'done', isErr = item.status === 'error', isProc = item.status === 'processing';
    const charLen = (item.extractedText || "").trim().length;
    let statusBadgeHtml = `<span class="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded font-bold">${escapeHtml(item.statusMsg || 'Đang xử lý...')}</span>`;
    
    if (isDone) {
      if (charLen > 0) {
        statusBadgeHtml = `<span class="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded font-bold">✅ Đã có văn bản (${charLen.toLocaleString()} ký tự)</span>`;
      } else if (isSkipOcrActive) {
        statusBadgeHtml = `<span class="text-[10px] text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded font-bold">⚡ Đã bỏ qua OCR (Chờ nhập tay)</span>`;
      } else {
        statusBadgeHtml = `<span class="text-[10px] text-amber-700 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded font-bold">⚠️ Chưa có chữ (0 ký tự)</span>`;
      }
    }
    if (isErr) {
      statusBadgeHtml = `<span class="text-[10px] text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded font-bold">❌ ${escapeHtml(item.statusMsg || 'Lỗi')}</span>`;
    }

    const reExtractBtnHtml = (item.isExisting && !isProc && !isSkipOcrActive)
      ? `<button type="button" onclick="window.reExtractExistingFileFromCloud(${idx})" class="h-6 px-2 rounded ${charLen === 0 ? 'bg-sky-600 hover:bg-sky-500 text-white font-extrabold shadow-sm animate-pulse' : 'bg-slate-100 hover:bg-sky-50 text-sky-700 border border-slate-300 font-semibold'} text-[10px] flex items-center gap-1 cursor-pointer transition" title="Tự động tải tệp gốc trên đám mây và quét lại toàn bộ chữ">🔄 Quét lại chữ</button>`
      : '';

    return `
      <div class="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 p-2 rounded-lg border ${charLen === 0 && isDone ? 'border-amber-300 bg-amber-50/20' : 'border-slate-200 bg-white'} text-xs">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          ${getFileBadgeMini(item.type)}
          <span class="font-medium text-slate-800 truncate" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
          <span class="text-[11px] text-slate-400 shrink-0">(${(item.size / 1024).toFixed(0)} KB)</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0 ml-auto">
          ${statusBadgeHtml}
          ${reExtractBtnHtml}
          <button type="button" onclick="window.removeUploadFileFromQueue(${idx})" class="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded font-bold cursor-pointer transition" title="Xóa tệp này">&times;</button>
        </div>
      </div>`;
  }).join('');

  if (footerSummary) {
    let totalCharsAllFiles = 0;
    state.uploadFilesQueue.forEach(f => { totalCharsAllFiles += (f.extractedText || "").length; });
    
    if (isSkipOcrActive) {
      footerSummary.innerHTML = `<span class="text-[#A51C30] font-bold">⚡ Đang bật: Chỉ dùng văn bản nhập tay (Đã có: ${totalCharsAllFiles.toLocaleString()} ký tự trong các tệp)</span>`;
    } else {
      footerSummary.textContent = anyProcessing ? "Đang xử lý dữ liệu tệp..." : `Đã sẵn sàng lưu ${state.uploadFilesQueue.length} tệp đính kèm (${totalCharsAllFiles.toLocaleString()} ký tự)`;
    }
  }
}

if (skipFileOcrCheckbox) {
  skipFileOcrCheckbox.addEventListener('change', () => {
    if (skipFileOcrCheckbox.checked) {
      state.uploadFilesQueue.forEach(f => {
        if (!f.extractedText) f.statusMsg = "Bỏ qua OCR (Dùng text nhập tay)";
      });
    }
    renderUploadQueueUI();
  });
}

window.reExtractExistingFileFromCloud = async (idx) => {
  if (!isAdmin() || !state.editingPostDocId) return;
  const itemObj = state.uploadFilesQueue[idx];
  const existingDoc = state.allDocuments.find(x => x.id === state.editingPostDocId);
  if (!itemObj || !existingDoc) return;

  const mySession = state.activeUploadSessionId;
  itemObj.status = "processing";
  itemObj.statusMsg = "Đang tải tệp gốc từ đám mây...";
  renderUploadQueueUI();

  try {
    const decoded = await fetchAttachedFileBinary(existingDoc, itemObj.fileId, (msg) => {
      if (mySession === state.activeUploadSessionId) {
        itemObj.statusMsg = msg;
        renderUploadQueueUI();
      }
    });

    if (!decoded || !decoded.bytes) {
      throw new Error("Không tìm thấy dữ liệu tệp gốc trên đám mây");
    }

    const ext = (itemObj.name.split('.').pop() || itemObj.type || "pdf").toLowerCase();
    let textResult = "";
    const onProgress = (msg) => {
      if (mySession === state.activeUploadSessionId) {
        itemObj.statusMsg = msg;
        renderUploadQueueUI();
      }
    };

    const freshBytesCopy = decoded.bytes.slice(0);

    if (ext === 'pdf') {
      textResult = await extractPDFBufferWithSmartOCR(freshBytesCopy.buffer, onProgress, () => mySession !== state.activeUploadSessionId);
    } else if (ext === 'docx') {
      itemObj.statusMsg = "Đang đọc tài liệu Word...";
      renderUploadQueueUI();
      textResult = cleanAndNormalizeVietnameseText((await window.mammoth.extractRawText({ arrayBuffer: freshBytesCopy.buffer })).value);
    } else if (['xlsx', 'xls', 'csv'].includes(ext)) {
      itemObj.statusMsg = "Đang đọc bảng tính Excel...";
      renderUploadQueueUI();
      textResult = extractCleanTextFromExcelWorkbook(window.XLSX.read(freshBytesCopy, { type: 'array' }));
    } else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
      const blob = new Blob([freshBytesCopy], { type: decoded.mime || 'image/png' });
      textResult = await extractImageFileWithSuperOCR(blob, onProgress, () => mySession !== state.activeUploadSessionId);
    } else {
      const dec = new TextDecoder('utf-8');
      textResult = cleanAndNormalizeVietnameseText(dec.decode(freshBytesCopy));
    }

    if (mySession !== state.activeUploadSessionId) return;
    itemObj.extractedText = (textResult || "").trim();
    itemObj.status = "done";
    itemObj.statusMsg = "Hoàn tất";
    userManualFullTextOverride = null;

    discoverSynonymSuggestionsFromText(itemObj.extractedText, `Tệp: ${itemObj.name}`);
  } catch (err) {
    if (mySession !== state.activeUploadSessionId) return;
    itemObj.status = "error";
    itemObj.statusMsg = err.message || "Lỗi quét lại chữ";
  }
  renderUploadQueueUI();
};

window.removeUploadFileFromQueue = (idx) => {
  if (!isAdmin()) return;
  const item = state.uploadFilesQueue[idx];
  if (item && item.isExisting) {
    if (!confirm(`⚠️ CẢNH BÁO BẢO VỆ DỮ LIỆU:\nBạn đang yêu cầu gỡ tệp "${item.name}" ra khỏi bài đăng này.\nBạn có chắc chắn muốn gỡ tệp này không?`)) {
      return;
    }
  }
  state.uploadFilesQueue.splice(idx, 1);
  renderUploadQueueUI();
};

if (fileInput) {
  fileInput.addEventListener('change', async (e) => {
    if (!isAdmin()) return;
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    e.target.value = "";

    const mySession = state.activeUploadSessionId;
    const shouldSkipOcr = Boolean(skipFileOcrCheckbox?.checked);

    for (const file of files) {
      const ext = file.name.split('.').pop().toLowerCase();
      const itemObj = {
        fileId: "f_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
        file, name: file.name, size: file.size, type: ext.toUpperCase(),
        base64Full: "", extractedText: "", status: "processing", 
        statusMsg: shouldSkipOcr ? "Đang nạp tệp gốc..." : "Đang đọc tệp..."
      };
      state.uploadFilesQueue.push(itemObj);
      renderUploadQueueUI();

      try {
        itemObj.base64Full = await readFileAsDataURL(file);
        if (mySession !== state.activeUploadSessionId) return;

        if (shouldSkipOcr) {
          itemObj.extractedText = "";
          itemObj.status = "done";
          itemObj.statusMsg = "Đã nạp tệp gốc (Bỏ qua OCR)";
          renderUploadQueueUI();
          continue;
        }

        let textResult = "";
        const onProgress = (msg) => {
          if (mySession === state.activeUploadSessionId) {
            itemObj.statusMsg = msg;
            renderUploadQueueUI();
          }
        };

        if (ext === 'pdf') {
          const ab = await file.arrayBuffer();
          textResult = await extractPDFBufferWithSmartOCR(ab, onProgress, () => mySession !== state.activeUploadSessionId);
        } else if (ext === 'docx') {
          itemObj.statusMsg = "Đang đọc tài liệu Word...";
          renderUploadQueueUI();
          const ab = await file.arrayBuffer();
          textResult = cleanAndNormalizeVietnameseText((await window.mammoth.extractRawText({ arrayBuffer: ab })).value);
        } else if (['xlsx', 'xls', 'csv'].includes(ext)) {
          itemObj.statusMsg = "Đang đọc bảng tính Excel...";
          renderUploadQueueUI();
          const ab = await file.arrayBuffer();
          textResult = extractCleanTextFromExcelWorkbook(window.XLSX.read(ab, { type: 'array' }));
        } else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
          textResult = await extractImageFileWithSuperOCR(file, onProgress, () => mySession !== state.activeUploadSessionId);
        } else if (ext === 'txt') {
          textResult = cleanAndNormalizeVietnameseText(await file.text());
        }

        if (mySession !== state.activeUploadSessionId) return;
        itemObj.extractedText = (textResult || "").trim();
        itemObj.status = "done";
        itemObj.statusMsg = "Hoàn tất";

        discoverSynonymSuggestionsFromText(itemObj.extractedText, `Tệp mới: ${itemObj.name}`);
      } catch (err) {
        if (mySession !== state.activeUploadSessionId) return;
        itemObj.status = "error";
        itemObj.statusMsg = err.message || "Lỗi xử lý";
      }
      renderUploadQueueUI();
    }
  });
}

window.pasteFromClipboardToNote = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) { alert("Clipboard đang trống!"); return; }
    const cleaned = cleanAndNormalizeVietnameseText(text);
    if (docContent) {
      docContent.value = (docContent.value ? (docContent.value + "\n\n") : "") + cleaned;
      if (charCount) charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
      discoverSynonymSuggestionsFromText(cleaned, "Văn bản dán trực tiếp");
    }
  } catch (err) {
    alert("Trình duyệt chặn truy cập Clipboard. Bạn vui lòng bấm chuột vào ô và nhấn Ctrl + V để dán!");
  }
};

window.triggerUploadTxtImport = () => { 
  if (isAdmin()) { 
    const inp = document.getElementById('uploadTxtFileInput'); 
    if (inp) { inp.value = ""; inp.click(); }
  } 
};

const uploadTxtInp = document.getElementById('uploadTxtFileInput');
if (uploadTxtInp) {
  uploadTxtInp.addEventListener('change', async (e) => {
    if (!isAdmin()) return;
    const txtFile = e.target.files[0]; 
    if (!txtFile) return;
    try {
      const cleaned = cleanAndNormalizeVietnameseText(await txtFile.text()).trim();
      if (docContent) {
        docContent.value = (docContent.value ? (docContent.value + "\n\n") : "") + cleaned;
        if (charCount) charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
        discoverSynonymSuggestionsFromText(cleaned, `Tệp .txt: ${txtFile.name}`);
      }
    } catch (err) { 
      alert("Lỗi khi đọc file .txt: " + err.message); 
    } finally { 
      e.target.value = ""; 
    }
  });
}

if (docContent) {
  docContent.addEventListener('input', () => { 
    if (charCount) charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`; 
  });
}

// ============================================================================
// 11. CỬA SỔ NHẬP VĂN BẢN ĐỘC LẬP THEO TỪNG TÀI LIỆU
// ============================================================================
window.openEditAllExtractedTextModal = () => {
  if (!isAdmin()) return;
  const m = document.getElementById('editAllTextModal');
  const container = document.getElementById('editAllFilesListContainer');
  const autoSaveInd = document.getElementById('editAllAutoSaveIndicator');
  const warningNotice = document.getElementById('legacyTextWarningNotice');
  const summaryFooter = document.getElementById('editAllFooterSummary');

  if (!container) return;

  if (autoSaveInd) {
    autoSaveInd.textContent = "✓ Đã tự động lưu";
    autoSaveInd.className = "text-[11px] text-emerald-700 font-extrabold bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap";
  }

  const isMultiFile = state.uploadFilesQueue.length > 1;
  const isLegacyLumped = isMultiFile && Boolean(state.editingPostDocId) && 
    (state.uploadFilesQueue[0]?.extractedText?.length > 50) && 
    state.uploadFilesQueue.slice(1).every(f => !f.extractedText || f.extractedText.trim().length === 0);

  if (warningNotice) {
    if (isLegacyLumped) {
      warningNotice.classList.remove('hidden');
    } else {
      warningNotice.classList.add('hidden');
    }
  }

  if (state.uploadFilesQueue.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2">
        <p class="text-xs text-slate-500 font-medium">Chưa có tệp đính kèm nào được chọn.</p>
        <p class="text-[11px] text-slate-400">Bạn có thể nhập văn bản trực tiếp ở ô "Cửa sổ Dán Văn bản trực tiếp" tại màn hình ngoài.</p>
      </div>`;
  } else {
    container.innerHTML = state.uploadFilesQueue.map((fItem, fIdx) => {
      const charLen = (fItem.extractedText || "").length;
      const isLumpWarning = isLegacyLumped && fIdx > 0;

      return `
        <div class="bg-white rounded-xl border ${isLumpWarning ? 'border-amber-300 ring-1 ring-amber-200' : 'border-slate-200'} shadow-2xs overflow-hidden flex flex-col">
          <div class="bg-slate-100/90 border-b border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <span class="text-xs font-black text-slate-400 w-5">#${fIdx + 1}</span>
              ${getFileBadgeMini(fItem.type)}
              <span class="font-bold text-xs sm:text-sm text-slate-800 truncate" title="${escapeHtml(fItem.name)}">${escapeHtml(fItem.name)}</span>
              <span class="text-[11px] text-slate-400 shrink-0">(${(fItem.size / 1024).toFixed(0)} KB)</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span id="charCountBadge_f_${fIdx}" class="text-[11px] font-bold ${charLen > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'} px-2 py-0.5 rounded-md">
                ${charLen.toLocaleString()} ký tự
              </span>
              <button type="button" onclick="window.pasteFromClipboardToFileText(${fIdx})" class="h-6 px-2 rounded bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-[10px] font-semibold cursor-pointer transition" title="Dán nhanh nội dung từ Clipboard vào tệp này">
                📋 Dán text
              </button>
            </div>
          </div>

          <div class="p-2.5 bg-white">
            <textarea id="fileTextarea_${fIdx}" rows="7" placeholder="Nhập hoặc dán nội dung văn bản của tệp [${escapeHtml(fItem.name)}] vào đây..." class="w-full border border-slate-300 focus:border-[#A51C30] focus:ring-1 focus:ring-rose-200 rounded-lg p-3 text-xs leading-relaxed font-mono text-slate-900 outline-none resize-y">${escapeHtml(fItem.extractedText || "")}</textarea>
          </div>
        </div>`;
    }).join('');

    state.uploadFilesQueue.forEach((fItem, fIdx) => {
      const ta = document.getElementById(`fileTextarea_${fIdx}`);
      const badge = document.getElementById(`charCountBadge_f_${fIdx}`);
      if (!ta) return;

      let timer = null;
      ta.addEventListener('input', () => {
        if (autoSaveInd) {
          autoSaveInd.textContent = "⏳ Đang lưu...";
          autoSaveInd.className = "text-[11px] text-amber-800 font-extrabold bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap";
        }

        clearTimeout(timer);
        timer = setTimeout(() => {
          fItem.extractedText = ta.value;
          const len = ta.value.length;
          if (badge) {
            badge.textContent = `${len.toLocaleString()} ký tự`;
            badge.className = `text-[11px] font-bold ${len > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'} px-2 py-0.5 rounded-md`;
          }
          if (autoSaveInd) {
            autoSaveInd.textContent = "✓ Đã tự động lưu";
            autoSaveInd.className = "text-[11px] text-emerald-700 font-extrabold bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap";
          }
          renderUploadQueueUI();
        }, 120);
      });
    });
  }

  if (summaryFooter) {
    summaryFooter.textContent = `Tổng cộng: ${state.uploadFilesQueue.length} tệp đính kèm. Văn bản của từng tệp được lưu hoàn toàn riêng biệt.`;
  }

  if (m) { 
    m.classList.remove('hidden'); 
    m.classList.add('flex'); 
  }
};

window.pasteFromClipboardToFileText = async (fIdx) => {
  const itemObj = state.uploadFilesQueue[fIdx];
  const ta = document.getElementById(`fileTextarea_${fIdx}`);
  if (!itemObj || !ta) return;

  try {
    const text = await navigator.clipboard.readText();
    if (!text) { alert("Clipboard đang trống!"); return; }
    const cleaned = cleanAndNormalizeVietnameseText(text);
    ta.value = (ta.value ? (ta.value + "\n\n") : "") + cleaned;
    ta.dispatchEvent(new Event('input'));
  } catch (err) {
    alert("Trình duyệt chặn truy cập Clipboard. Bạn vui lòng bấm chuột vào ô và nhấn Ctrl + V để dán!");
  }
};

window.closeEditAllTextModal = () => {
  const m = document.getElementById('editAllTextModal');
  if (m) { 
    m.classList.add('hidden'); 
    m.classList.remove('flex'); 
  }
  renderUploadQueueUI();
};

window.saveEditAllTextModal = () => {
  window.closeEditAllTextModal();
};

// 12. BỘ CHỌN THẺ PHÂN LOẠI 1 CHẠM
export function renderUploadTagsSelector() {
  const container = document.getElementById('uploadTagsSelectorList');
  if (!container) return;

  const categoriesList = getUnifiedCategoriesList().filter(c => c !== "Tài liệu chung");

  if (categoriesList.length === 0) {
    container.innerHTML = `<span class="text-xs text-slate-400 italic">Chưa có thẻ riêng nào. Bài đăng sẽ tự động vào "Tài liệu chung". Bấm "+ Tạo thẻ mới" để thêm thẻ.</span>`;
    return;
  }

  container.innerHTML = categoriesList.map(tag => {
    const isSelected = selectedUploadTags.has(tag);
    const activeCls = isSelected
      ? "bg-[#A51C30] text-white font-bold border border-[#A51C30] shadow-xs"
      : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-300 font-medium";

    return `
      <button type="button" onclick="window.toggleUploadTagSelection('${escapeHtml(tag)}')" class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs transition cursor-pointer select-none ${activeCls}">
        <span>${isSelected ? '✓ ' : ''}${escapeHtml(tag)}</span>
      </button>`;
  }).join('');
}

window.renderUploadTagsSelector = renderUploadTagsSelector;

window.toggleUploadTagSelection = (tagName) => {
  if (selectedUploadTags.has(tagName)) {
    selectedUploadTags.delete(tagName);
  } else {
    selectedUploadTags.delete("Tài liệu chung");
    selectedUploadTags.add(tagName);
  }
  if (selectedUploadTags.size === 0) {
    selectedUploadTags.add("Tài liệu chung");
  }
  renderUploadTagsSelector();
};

// 13. Mở cửa sổ Sửa bài đăng
window.openEditPostModal = async (docId) => {
  if (!isAdmin() || !docId) return;
  const item = state.allDocuments.find(x => x.id === docId);
  if (!item) return;

  resetUploadFormFields();
  state.editingPostDocId = docId;
  state.uploadSessionCounter++;
  state.activeUploadSessionId = state.uploadSessionCounter;
  userManualFullTextOverride = null;

  const mainHeading = document.getElementById('uploadModalMainHeading');
  const subHeading = document.getElementById('uploadModalSubHeading');
  if (mainHeading) mainHeading.textContent = `✏️ Chỉnh sửa Bài đăng: "${item.title}"`;
  if (subHeading) subHeading.textContent = "Thêm/bớt tệp đính kèm, gắn nhiều thẻ phân loại hoặc cập nhật văn bản bài đăng";
  if (saveBtn) saveBtn.textContent = "Lưu thay đổi bài đăng";

  if (docTitle) docTitle.value = item.title;

  const effectiveTags = getDocEffectiveTags(item);
  selectedUploadTags = new Set(effectiveTags);
  renderUploadTagsSelector();

  const notePage = (item.indexedPages || []).find(p => p.isNote);
  if (docContent) {
    docContent.value = notePage ? notePage.rawText.trim() : "";
    if (charCount) charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
  }

  if (skipFileOcrCheckbox) {
    skipFileOcrCheckbox.checked = true;
  }

  const revCb = document.getElementById('uploadMarkReviewedCheckbox');
  if (revCb) revCb.checked = Boolean(item.textReviewed);

  const filesCount = (item.filesList || []).length;
  state.uploadFilesQueue = (item.filesList || []).map((f, fIdx) => {
    const matchedPages = (item.indexedPages || []).filter(p => {
      if (p.isNote) return false;
      if (filesCount === 1) return true;
      if (p.fileName && p.fileName === f.fileName) return true;
      if (!p.fileName && fIdx === 0) return true;
      return false;
    });

    let pTexts = matchedPages.map(p => {
      const isPdf = (p.fileType === 'PDF') || ((f.fileType || '').toUpperCase() === 'PDF');
      const tag = p.sheetName ? `[Sheet: ${p.sheetName}]` : (isPdf ? `[Trang ${p.pageNum}]` : '');
      return `${tag}\n${(p.rawText || '').trim()}`.trim();
    }).join("\n\n");

    if (!pTexts && filesCount === 1 && item.content) {
      pTexts = item.content.replace(/\[Ghi chú văn bản\][\s\S]*?(?=\[Tệp:|\[Trang |\[Sheet:|$)/i, '').trim();
    }

    return {
      fileId: f.fileId, name: f.fileName, size: f.fileSize || 0, type: f.fileType || "PDF",
      totalChunks: f.totalChunks || 0,
      base64Full: "", isExisting: true, 
      extractedText: pTexts, 
      status: "done", 
      statusMsg: pTexts.length > 0 ? "Đã có văn bản trên đám mây" : "Chưa có chữ (Chờ nhập tay)"
    };
  });

  renderUploadQueueUI();
  const m = document.getElementById('uploadModal');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
};

function resetUploadFormFields() {
  state.editingPostDocId = null;
  userManualFullTextOverride = null;
  isExtractModeActive = false;
  extractSourceDoc = null;
  extractSourceFile = null;

  const extractSec = document.getElementById('extractModeSection');
  const normalTitleSec = document.getElementById('normalTitleSection');
  if (extractSec) extractSec.classList.add('hidden');
  if (normalTitleSec) normalTitleSec.classList.remove('hidden');

  const mainHeading = document.getElementById('uploadModalMainHeading');
  const subHeading = document.getElementById('uploadModalSubHeading');
  if (mainHeading) mainHeading.textContent = "Đăng tải Bài đăng & Đa tệp Tài liệu lên Đám mây";
  if (subHeading) subHeading.textContent = "Đính kèm đồng thời nhiều tài liệu: PDF, Word, Excel, Ảnh, Text trực tiếp...";
  if (saveBtn) saveBtn.textContent = "Lưu bài đăng";
  if (docTitle) docTitle.value = ""; 
  if (docContent) docContent.value = ""; 
  if (fileInput) fileInput.value = "";

  if (skipFileOcrCheckbox) skipFileOcrCheckbox.checked = true;

  state.uploadFilesQueue = [];
  const uTxt = document.getElementById('uploadTxtFileInput'); 
  if (uTxt) uTxt.value = "";
  const revCb = document.getElementById('uploadMarkReviewedCheckbox'); 
  if (revCb) revCb.checked = false;
  if (charCount) charCount.textContent = "0 ký tự";

  const defaultTag = (state.currentSelectedTag && state.currentSelectedTag !== 'ALL') ? state.currentSelectedTag : "Tài liệu chung";
  selectedUploadTags = new Set([defaultTag]);
  renderUploadTagsSelector();

  renderUploadQueueUI();
  if (saveBtn) saveBtn.disabled = false;
}

window.openUploadModal = async () => {
  if (!isAdmin()) return;
  state.uploadSessionCounter++; 
  state.activeUploadSessionId = state.uploadSessionCounter; 
  state.saveAbortRequested = true;
  resetUploadFormFields(); 
  renderUploadTagsSelector();
  const m = document.getElementById('uploadModal'); 
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
};

window.closeUploadModal = async () => {
  state.uploadSessionCounter++; 
  state.activeUploadSessionId = state.uploadSessionCounter; 
  state.saveAbortRequested = true;
  const m = document.getElementById('uploadModal'); 
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
  resetUploadFormFields();
};

window.updateUploadFolderDropdown = () => {
  renderUploadTagsSelector();
};

window.updateUploadTagDropdown = () => {
  renderUploadTagsSelector();
};

// 14. BỘ CẢM BIẾN BẢO VỆ DỮ LIỆU CŨ TRƯỚC KHI LƯU
function verifyDataSafetyBeforeSave(existingDoc, newCombinedContent) {
  if (!existingDoc) {
    return { action: 'PROCEED', finalContent: newCombinedContent };
  }

  const oldContent = (existingDoc.content || "").trim();
  const newContent = (newCombinedContent || "").trim();
  const oldLen = oldContent.length;
  const newLen = newContent.length;

  if (oldLen > 50 && (newLen === 0 || newLen < oldLen * 0.65)) {
    const choice = prompt(
      `🛡️ CẢNH BÁO BẢO VỆ DỮ LIỆU CŨ (PHÁT HIỆN NGUY CƠ MẤT VĂN BẢN):\n\n` +
      `• Bài đăng "${existingDoc.title}" trên đám mây đang có: ${oldLen.toLocaleString()} ký tự.\n` +
      `• Dữ liệu mới chuẩn bị lưu chỉ có: ${newLen.toLocaleString()} ký tự.\n\n` +
      `Hãy nhập số (1, 2 hoặc 3) để chọn giải pháp xử lý:\n` +
      `👉 Nhập 1 (Mặc định - An toàn nhất): Giữ nguyên 100% văn bản cũ (${oldLen.toLocaleString()} ký tự), chỉ cập nhật Tên bài / Thẻ.\n` +
      `👉 Nhập 2: Dừng lưu ngay để tôi kiểm tra lại văn bản.\n` +
      `👉 Nhập 3: Tôi chủ động muốn thay thế bằng nội dung mới (${newLen.toLocaleString()} ký tự).`,
      "1"
    );

    if (choice === null || choice.trim() === "2") {
      return { action: 'ABORT', finalContent: oldContent };
    }
    if (choice.trim() === "3") {
      return { action: 'PROCEED', finalContent: newCombinedContent };
    }
    return { action: 'PROCEED', finalContent: existingDoc.content };
  }

  return { action: 'PROCEED', finalContent: newCombinedContent };
}

// 15. LƯU BÀI ĐĂNG (KẾ THỪA HỘP KHOANH & GHI CHÚ THEO TRANG SANG BẢN TRÍCH MỚI)
if (saveBtn) {
  saveBtn.addEventListener('click', async () => {
    if (!isAdmin()) return;
    let title = docTitle ? docTitle.value.trim() : "";

    // XỬ LÝ TIÊU ĐỀ 2 PHẦN KHI Ở CHẾ ĐỘ TẠO BẢN TRÍCH
    if (isExtractModeActive) {
      const mainTitleEl = document.getElementById('extractMainTitleInput');
      const subTitleEl = document.getElementById('extractSubTitleInput');
      let mainTitleVal = (mainTitleEl ? mainTitleEl.value.trim() : "");
      
      // LUÔN BẢO ĐẢM TỰA ĐỀ CHÍNH CÓ DẤU NGOẶC KÉP: Trích "[Tên tài liệu gốc]"
      if (!mainTitleVal) {
        mainTitleVal = `Trích "${extractSourceDoc?.title || 'Tài liệu'}"`;
      } else if (!mainTitleVal.includes('"') && !mainTitleVal.includes('“')) {
        const cleanInner = mainTitleVal.replace(/^Trích\s*/i, '').trim();
        mainTitleVal = `Trích "${cleanInner}"`;
      }

      const subTitleVal = subTitleEl ? subTitleEl.value.trim() : "";
      if (!subTitleVal) {
        alert("⚠️ BẮT BUỘC NHẬP TỰA ĐỀ PHỤ:\nVui lòng nhập Tựa đề phụ (mục 3) để mô tả nội dung bản trích trước khi lưu!");
        subTitleEl?.focus();
        return;
      }
      title = `${mainTitleVal} - ${subTitleVal}`;
    }

    const directNote = cleanAndNormalizeVietnameseText(docContent ? docContent.value.trim() : "");
    
    let tagsArray = Array.from(selectedUploadTags).filter(t => t && t.trim());
    if (tagsArray.length === 0) tagsArray = ["Tài liệu chung"];
    const primaryTag = tagsArray[0];

    const isReviewed = Boolean(document.getElementById('uploadMarkReviewedCheckbox')?.checked);

    if (state.uploadFilesQueue.length === 0 && !directNote) {
      alert("Vui lòng đính kèm ít nhất một tệp tài liệu hoặc nhập nội dung văn bản trực tiếp trước khi lưu!");
      return;
    }

    if (!title) {
      title = state.uploadFilesQueue.length > 0 ? state.uploadFilesQueue[0].name.replace(/\.[^/.]+$/, "") : ("Bài đăng " + new Date().toLocaleDateString('vi-VN'));
    }

    const isEditing = Boolean(state.editingPostDocId && !isExtractModeActive);
    const existingDoc = isEditing ? state.allDocuments.find(x => x.id === state.editingPostDocId) : null;

    // GHÉP VĂN BẢN CHUẨN THEO TỪNG TỆP ĐÍNH KÈM
    let combinedFullContent = "";
    if (directNote) {
      combinedFullContent += `[Ghi chú văn bản]\n${directNote}\n\n`;
    }

    state.uploadFilesQueue.forEach(fItem => {
      const fText = (fItem.extractedText || "").trim();
      if (fText) {
        if (!/^\[Tệp:/i.test(fText)) {
          combinedFullContent += `[Tệp: ${fItem.name}]\n${fText}\n\n`;
        } else {
          combinedFullContent += `${fText}\n\n`;
        }
      }
    });

    combinedFullContent = combinedFullContent.trim();

    if (isEditing && existingDoc) {
      const safetyCheck = verifyDataSafetyBeforeSave(existingDoc, combinedFullContent);
      if (safetyCheck.action === 'ABORT') {
        return;
      }
      combinedFullContent = safetyCheck.finalContent;
    }

    discoverSynonymSuggestionsFromText(combinedFullContent, `Bài mới: ${title}`);

    // KẾ THỪA HỘP KHOANH & GHI CHÚ THEO TRANG CHO BẢN TRÍCH MỚI
    let finalAnnotations = [];
    let finalDrawings = [];

    if (isExtractModeActive && extractSourceDoc) {
      const sortedPages = Array.from(extractSelectedPagesSet).sort((a, b) => a - b);
      
      // Sao chép và chuyển đổi số trang cho các Hộp khoanh nét vẽ
      const srcDrawings = Array.isArray(extractSourceDoc.drawings) ? extractSourceDoc.drawings : [];
      finalDrawings = srcDrawings
        .filter(d => sortedPages.includes(d.pageNum))
        .map(d => {
          const newPageNum = sortedPages.indexOf(d.pageNum) + 1;
          return {
            ...d,
            id: "drw_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
            pageNum: newPageNum,
            fileId: null
          };
        });

      // Sao chép và chuyển đổi số trang cho các Ghi chú trang
      const srcAnnots = Array.isArray(extractSourceDoc.annotations) ? extractSourceDoc.annotations : [];
      finalAnnotations = srcAnnots
        .filter(a => sortedPages.includes(a.pageNum))
        .map(a => {
          const newPageNum = sortedPages.indexOf(a.pageNum) + 1;
          return {
            ...a,
            id: "pnote_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
            pageNum: newPageNum,
            fileId: null
          };
        });
    } else {
      finalAnnotations = existingDoc?.annotations || [];
      finalDrawings = existingDoc?.drawings || [];
    }

    const mySaveSessionId = state.activeUploadSessionId;
    state.saveAbortRequested = false; 
    saveBtn.disabled = true;
    const newlyCreatedMainDocIds = [];

    try {
      const docGroupId = isEditing 
        ? (existingDoc?.docGroupId || existingDoc?.id || ("doc_" + Date.now())) 
        : ("doc_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7));
      const nowStr = new Date().toLocaleString('vi-VN');
      const baseMs = isEditing ? (existingDoc?.createdAtMs || Date.now()) : Date.now();

      const savedFilesMetaList = [];
      for (let fIdx = 0; fIdx < state.uploadFilesQueue.length; fIdx++) {
        const fItem = state.uploadFilesQueue[fIdx];
        const fileChunkKey = `${docGroupId}_${fItem.fileId}`;
        let totalChunks = fItem.totalChunks || 0;

        if (fItem.base64Full) {
          const rawChunks = [];
          for (let i = 0; i < fItem.base64Full.length; i += MAX_BASE64_CHARS) {
            rawChunks.push(fItem.base64Full.substring(i, i + MAX_BASE64_CHARS));
          }
          totalChunks = rawChunks.length;

          for (let cIdx = 0; cIdx < rawChunks.length; cIdx++) {
            if (state.saveAbortRequested || mySaveSessionId !== state.activeUploadSessionId) throw new Error('UPLOAD_CANCELED');
            saveBtn.textContent = `Lưu tệp ${fIdx + 1}/${state.uploadFilesQueue.length} (${Math.round(((cIdx + 1) / totalChunks) * 100)}%)...`;
            await addDoc(fileChunksColRef, {
              docGroupId, fileId: fItem.fileId, fileChunkKey, chunkIndex: cIdx, totalChunks,
              fileName: fItem.name, fileType: fItem.type, fileSize: fItem.size, data: rawChunks[cIdx]
            });
          }
          try { binaryCache.set(fileChunkKey, base64DataUrlToUint8Array(fItem.base64Full)); } catch (e) {}
        }

        savedFilesMetaList.push({
          fileId: fItem.fileId, fileName: fItem.name, fileType: fItem.type, fileSize: fItem.size,
          hasChunkedFile: Boolean(fItem.base64Full || fItem.isExisting), totalChunks
        });
      }

      const textChunks = [];
      for (let i = 0; i < combinedFullContent.length; i += MAX_TEXT_CHARS) {
        textChunks.push(combinedFullContent.substring(i, i + MAX_TEXT_CHARS));
      }
      if (textChunks.length === 0) textChunks.push("");

      for (let tIdx = 0; tIdx < textChunks.length; tIdx++) {
        if (state.saveAbortRequested || mySaveSessionId !== state.activeUploadSessionId) throw new Error('UPLOAD_CANCELED');
        saveBtn.textContent = `Lưu bài đăng (${tIdx + 1}/${textChunks.length})...`;
        const newDocRef = await addDoc(colRef, {
          docGroupId, partIndex: tIdx, totalParts: textChunks.length, title, 
          category: primaryTag, 
          tag: primaryTag,
          tags: tagsArray,
          fileType: savedFilesMetaList.length > 0 ? savedFilesMetaList[0].fileType : "TEXT",
          fileName: savedFilesMetaList.length > 0 ? savedFilesMetaList[0].fileName : "Văn bản",
          filesList: savedFilesMetaList, 
          hasChunkedFile: Boolean(existingDoc?.hasChunkedFile || savedFilesMetaList.some(f => f.hasChunkedFile)),
          fileData: (tIdx === 0 && existingDoc?.fileData) ? existingDoc.fileData : null,
          indexVersion: 2, textReviewed: isReviewed,
          textReviewedAt: isReviewed ? nowStr : (existingDoc?.textReviewedAt || null),
          content: textChunks[tIdx], createdAt: existingDoc?.createdAt || nowStr,
          createdAtMs: baseMs, timestamp: serverTimestamp(),
          annotations: finalAnnotations, // Kế thừa ghi chú trang
          drawings: finalDrawings // Kế thừa nét vẽ khoanh hộp
        });
        newlyCreatedMainDocIds.push(newDocRef.id);
      }

      if (isEditing && existingDoc && newlyCreatedMainDocIds.length === textChunks.length) {
        for (const oldMainId of (existingDoc.allDocIds || [existingDoc.id])) {
          if (!newlyCreatedMainDocIds.includes(oldMainId)) {
            try { await deleteDoc(doc(db, "tai_lieu_trien_khai", oldMainId)); } catch (e) {}
          }
        }
      }

      userManualFullTextOverride = null;
      tagsArray.forEach(t => state.openFoldersState.add(t));
      if (mySaveSessionId === state.activeUploadSessionId) await window.closeUploadModal();
      await loadDocuments();
    } catch (err) {
      if (isEditing && existingDoc && newlyCreatedMainDocIds.length > 0) {
        for (const partialId of newlyCreatedMainDocIds) {
          try { await deleteDoc(doc(db, "tai_lieu_trien_khai", partialId)); } catch (e) {}
        }
      }
      if (err && err.message === 'UPLOAD_CANCELED') return;
      if (mySaveSessionId === state.activeUploadSessionId) alert("Lỗi khi lưu bài đăng (Dữ liệu cũ vẫn an toàn 100%): " + err.message);
    } finally {
      if (mySaveSessionId === state.activeUploadSessionId && saveBtn) { 
        saveBtn.disabled = false; 
        saveBtn.textContent = "Lưu bài đăng"; 
      }
    }
  });
}

// 16. Xóa bài đăng vĩnh viễn
window.deleteDocument = async (id) => {
  if (!isAdmin()) return;
  const item = state.allDocuments.find(x => x.id === id); 
  if (!item) return;
  if (!confirm(`⚠️ XÁC NHẬN XÓA VĨNH VIỄN:\nBạn có chắc muốn xóa vĩnh viễn bài đăng "${item.title}" và toàn bộ tệp đính kèm không?`)) return;
  try {
    for (const docId of (item.allDocIds || [id])) {
      await deleteDoc(doc(db, "tai_lieu_trien_khai", docId));
    }
    if (item.docGroupId) {
      const snap = await getDocs(query(fileChunksColRef, where("docGroupId", "==", item.docGroupId)));
      for (const chunkDoc of snap.docs) {
        await deleteDoc(doc(db, "tai_lieu_file_chunks", chunkDoc.id));
      }
      binaryCache.clear(); 
      pdfDocumentCache.clear();
    }
    await loadDocuments();
  } catch (err) { 
    alert("Lỗi khi xóa tài liệu: " + err.message); 
  }
};

applyRolePermissionsUI();
setupTextSelectionListener();
