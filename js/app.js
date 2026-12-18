// ============================================================================
// FILE: js/app.js
// NÂNG CẤP: CHỈ MỤC TÌM KIẾM TOÀN DIỆN MỌI VỊ TRÍ (TIÊU ĐỀ, THẺ, TÊN TỆP, GHI CHÚ TRANG)
// + NẠP TEXT TỰ ĐỘNG LƯU THÀNH TỆP ĐỘC LẬP + INDEXEDDB 0.02s
// ============================================================================

import { 
  app, auth, db, colRef, fileChunksColRef, folderConfigDocRef, tagConfigDocRef, synonymConfigDocRef,
  binaryCache, pdfDocumentCache, MAX_TEXT_CHARS, MAX_BASE64_CHARS, PPT_TO_PDF_CONVERTER_URL,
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

// Tích hợp bộ nhớ đệm tầng sâu IndexedDB
import { 
  getDocsFromLocalDb, saveDocsToLocalDb, deleteDocFromLocalDb 
} from "./db-cache.js";
import { 
  extractPptxTextFromArrayBuffer, buildExtractedPptxBytes 
} from "./pptx-engine.js";

let userManualFullTextOverride = null;
let selectedUploadTags = new Set(["Tài liệu chung"]);

// Trạng thái khung "📝 Nạp text" tự động lưu thành tệp riêng
let activeQuickTextFileId = null;
let activeQuickTextAutoName = "";
let quickTextAutoSaveTimer = null;

// Trạng thái chế độ "✂️ Tạo bản trích"
let isExtractModeActive = false;
let extractSourceDoc = null;
let extractSourceFile = null;
let extractAnchorPage = 1;
let extractTotalPages = 1;
let extractSelectedPagesSet = new Set([1]);

// Danh sách các gợi ý từ đồng nghĩa phát hiện ngầm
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

// 2. Phân quyền Người dùng & Quản trị viên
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
  const viewerAdminActionsGroup = document.getElementById('viewerAdminActionsGroup');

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
    
    if (viewerAdminActionsGroup) {
      viewerAdminActionsGroup.classList.remove('hidden');
      viewerAdminActionsGroup.classList.add('flex');
    }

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
    
    if (viewerAdminActionsGroup) {
      viewerAdminActionsGroup.classList.add('hidden');
      viewerAdminActionsGroup.classList.remove('flex');
    }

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
  if (window.closeQuickTextModal) window.closeQuickTextModal();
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

// 4. BỘ DÒ TÌM & GỢI Ý TỪ ĐỒNG NGHĨA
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
        Hiện chưa có gợi ý từ đồng nghĩa mới nào chờ duyệt.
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
          <input type="text" id="pending-syn-input-${item.id}" value="${escapeHtml(defaultVal)}" class="w-full border border-slate-300 focus:border-[#A51C30] focus:ring-1 focus:ring-rose-200 rounded-md px-2.5 py-1 text-xs font-bold text-slate-800 bg-amber-50/30 outline-none" title="Chỉnh sửa các từ tại đây trước khi bấm Duyệt">
        </div>
        <div class="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
          <button type="button" onclick="window.approvePendingSynonym('${item.id}')" class="h-7 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-[11px] shadow-2xs transition cursor-pointer flex items-center gap-1" title="Duyệt và thêm vào Từ điển">
            <span>✅ Duyệt & Lưu</span>
          </button>
          <button type="button" onclick="window.dismissPendingSynonym('${item.id}')" class="h-7 px-2.5 rounded-md bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 font-bold text-[11px] transition cursor-pointer" title="Bỏ qua">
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
    alert("Vui lòng giữ lại ít nhất 2 từ đồng nghĩa trước khi duyệt!");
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
      alert("Đã quét xong kho tài liệu! Không có từ mới nào.");
    }
  }
};

// 5. QUẢN LÝ TỪ ĐIỂN ĐỒNG NGHĨA CHÍNH THỨC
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
          <button type="button" onclick="window.editSynonymGroup('${group.id}')" class="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-amber-50 text-slate-700 hover:text-amber-800 border border-slate-200 text-xs font-bold transition cursor-pointer" title="Chỉnh sửa nhóm này">✏️ Sửa</button>
          <button type="button" onclick="window.deleteSynonymGroup('${group.id}')" class="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-700 border border-slate-200 text-xs font-bold transition cursor-pointer" title="Xóa nhóm này">✕</button>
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
    alert("Vui lòng nhập các từ đồng nghĩa cách nhau bằng dấu phẩy!");
    inp.focus();
    return;
  }

  const words = raw.split(/[,;]+/).map(w => cleanAndNormalizeVietnameseText(w.trim())).filter(Boolean);
  const uniqueWords = [...new Set(words)];

  if (uniqueWords.length < 2) {
    alert("Một nhóm từ đồng nghĩa cần có ít nhất 2 từ trở lên!");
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
  const editedRaw = prompt("✏️ Chỉnh sửa các từ đồng nghĩa (cách nhau bằng dấu phẩy):", currentStr);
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

  if (!confirm(`Bạn có chắc muốn xóa nhóm từ: "${(group.words || []).join(' ⟷ ')}" không?`)) return;

  state.customSynonyms = state.customSynonyms.filter(g => g.id !== groupId);
  updateCustomSynonyms(state.customSynonyms);
  window.renderSynonymsListModal();
  await syncSynonymsToCloud();
  performSearch();
};

window.resetToDefaultSynonyms = async () => {
  if (!isAdmin()) return;
  if (!confirm("Bạn có muốn khôi phục đầy đủ 80 nhóm từ điển chuẩn ngành Hàng không không?")) return;

  const existingCustomGroups = (state.customSynonyms || []).filter(g => !String(g.id).startsWith("syn_") || parseInt(String(g.id).replace("syn_", ""), 10) > 100);
  const merged = [...existingCustomGroups, ...JSON.parse(JSON.stringify(DEFAULT_AVIATION_SYNONYMS))];

  updateCustomSynonyms(merged);
  window.renderSynonymsListModal();
  await syncSynonymsToCloud();
  performSearch();
};

// 6. TÍNH NĂNG "✂️ TẠO BẢN TRÍCH" ĐA ĐỊNH DẠNG (PDF, POWERPOINT, EXCEL, WORD, ẢNH, TEXT)
let extractFileType = "PDF";
let extractAllExcelSheets = [];
let extractSelectedSheetsSet = new Set();
let extractCustomTextBound = false;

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

  // Chế độ chọn Sheet cho Excel
  if (['XLSX', 'XLS', 'CSV'].includes(extractFileType)) {
    container.innerHTML = extractAllExcelSheets.map((sName, sIdx) => {
      const isSel = extractSelectedSheetsSet.has(sName);
      const btnCls = isSel
        ? "bg-[#A51C30] text-white font-extrabold border-[#A51C30] shadow-xs"
        : "bg-white text-slate-700 hover:bg-slate-100 border-slate-300 font-semibold";
      return `
        <button type="button" onclick="window.toggleExtractQuickSheet(${sIdx})" class="px-2.5 py-1 rounded-lg border text-xs transition cursor-pointer select-none ${btnCls}">
          <span>${isSel ? '✓ ' : '+ '}Sheet: ${escapeHtml(sName)}</span>
        </button>`;
    }).join('');
    return;
  }

  // Chế độ chọn Trang (PDF) hoặc Slide (PowerPoint)
  const unitLabel = (extractFileType === 'PPTX' || extractFileType === 'PPT') ? 'Slide' : 'Trang';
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
        <span>${isSel ? '✓ ' : '+ '}${unitLabel} ${p}${isAnchor ? ' (Đang xem)' : ''}</span>
      </button>`;
  }).join('');
}

window.toggleExtractQuickSheet = async (sheetIdx) => {
  const sName = extractAllExcelSheets[sheetIdx];
  if (!sName) return;
  if (extractSelectedSheetsSet.has(sName)) {
    if (extractSelectedSheetsSet.size <= 1) {
      alert("Cần chọn ít nhất 1 Sheet để tạo bản trích!");
      return;
    }
    extractSelectedSheetsSet.delete(sName);
  } else {
    extractSelectedSheetsSet.add(sName);
  }
  renderExtractQuickPagesPills();
  await rebuildExtractedPdfAndTextInQueue();
};

window.toggleExtractQuickPage = async (pageNum) => {
  const p = parseInt(pageNum, 10);
  if (isNaN(p) || p < 1 || p > extractTotalPages) return;

  if (extractSelectedPagesSet.has(p)) {
    if (extractSelectedPagesSet.size <= 1) {
      alert("Cần chọn ít nhất 1 trang/slide để tạo bản trích!");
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
    alert(`Vui lòng nhập số hợp lệ từ 1 đến ${extractTotalPages}!`);
    return;
  }

  extractSelectedPagesSet = parsedPages;
  renderExtractQuickPagesPills();
  await rebuildExtractedPdfAndTextInQueue();
};

async function rebuildExtractedPdfAndTextInQueue() {
  if (!isExtractModeActive || !extractSourceDoc) return;
  const mySession = state.activeUploadSessionId;
  const cleanSrcName = (extractSourceFile?.fileName || extractSourceDoc.title || "Tai_lieu").replace(/\.[^/.]+$/, "");
  const sourcePages = (extractSourceDoc.indexedPages || []).filter(
    p => !p.isNote && !p.isPageAnnotation && !p.isFileNameBlock && !p.isMetaBlock
  );

  // 1. TRÍCH EXCEL THEO SHEET (tạo file .xlsx độc lập)
  if (['XLSX', 'XLS', 'CSV'].includes(extractFileType)) {
    const selectedSheets = extractAllExcelSheets.filter(s => extractSelectedSheetsSet.has(s));
    if (selectedSheets.length === 0) return;
    const extractedFileName = `Trich_${cleanSrcName}_${selectedSheets.length}Sheet.xlsx`;
    const queueItem = {
      fileId: "f_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      name: extractedFileName, size: 0, type: "XLSX",
      base64Full: "", extractedText: "", status: "processing",
      statusMsg: `Đang trích ${selectedSheets.length} Sheet...`
    };
    state.uploadFilesQueue = [queueItem];
    renderUploadQueueUI();

    try {
      const decoded = await fetchAttachedFileBinary(extractSourceDoc, extractSourceFile?.fileId);
      if (mySession !== state.activeUploadSessionId) return;
      if (decoded && decoded.bytes && window.XLSX) {
        const srcWb = window.XLSX.read(decoded.bytes, { type: 'array' });
        const newWb = window.XLSX.utils.book_new();
        selectedSheets.forEach(sName => {
          if (srcWb.Sheets[sName]) {
            window.XLSX.utils.book_append_sheet(newWb, srcWb.Sheets[sName], sName);
          }
        });
        const outArray = window.XLSX.write(newWb, { bookType: 'xlsx', type: 'array' });
        const outBytes = new Uint8Array(outArray);
        queueItem.size = outBytes.byteLength;
        queueItem.base64Full = uint8ArrayToBase64DataUrl(outBytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        queueItem.extractedText = extractCleanTextFromExcelWorkbook(newWb);
      }
      queueItem.status = "done";
      queueItem.statusMsg = `Đã trích ${selectedSheets.length} Sheet (${selectedSheets.join(", ")})`;
    } catch (err) {
      queueItem.status = "done";
      queueItem.statusMsg = "Đã chuẩn bị bản trích Excel";
    }
    renderUploadQueueUI();
    return;
  }

  // 2. TRÍCH ẢNH (giữ nguyên ảnh gốc + văn bản tóm tắt + kế thừa hộp khoanh & ghi chú)
  if (['PNG', 'JPG', 'JPEG', 'WEBP'].includes(extractFileType)) {
    const extLower = extractFileType.toLowerCase();
    const customTextEl = document.getElementById('extractCustomTextInput');
    const customText = cleanAndNormalizeVietnameseText(customTextEl ? customTextEl.value.trim() : "");
    const extractedFileName = `Trich_${cleanSrcName}.${extLower}`;
    const queueItem = {
      fileId: "f_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      name: extractedFileName, size: 0, type: extractFileType,
      base64Full: "", extractedText: customText, status: "processing",
      statusMsg: "Đang nạp ảnh gốc cho bản trích..."
    };
    state.uploadFilesQueue = [queueItem];
    renderUploadQueueUI();

    try {
      const decoded = await fetchAttachedFileBinary(extractSourceDoc, extractSourceFile?.fileId);
      if (mySession !== state.activeUploadSessionId) return;
      if (decoded && decoded.bytes) {
        queueItem.size = decoded.bytes.byteLength;
        queueItem.base64Full = uint8ArrayToBase64DataUrl(decoded.bytes, decoded.mime || `image/${extLower}`);
      }
      queueItem.status = "done";
      queueItem.statusMsg = "Đã sẵn sàng trích xuất ảnh";
    } catch (e) {
      queueItem.status = "done";
      queueItem.statusMsg = "Đã sẵn sàng";
    }
    renderUploadQueueUI();
    return;
  }

  // 3. TRÍCH WORD / TEXT (tạo tệp văn bản trích độc lập từ đoạn đã chọn/chỉnh sửa)
  if (['DOCX', 'DOC', 'TXT', 'TEXT'].includes(extractFileType)) {
    const customTextEl = document.getElementById('extractCustomTextInput');
    const customText = cleanAndNormalizeVietnameseText(customTextEl ? customTextEl.value.trim() : "");
    const utf8Bytes = new TextEncoder().encode(customText || "(Bản trích văn bản)");
    const queueItem = {
      fileId: "f_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      name: `Trich_${cleanSrcName}.txt`,
      size: utf8Bytes.byteLength,
      type: "TXT",
      base64Full: uint8ArrayToBase64DataUrl(utf8Bytes, "text/plain;charset=utf-8"),
      extractedText: customText,
      status: "done",
      statusMsg: `Đã sẵn sàng bản trích (${customText.length.toLocaleString()} ký tự)`
    };
    state.uploadFilesQueue = [queueItem];
    renderUploadQueueUI();
    return;
  }

  // 4. TRÍCH PDF HOẶC POWERPOINT (.PPTX) THEO TRANG / SLIDE
  const sortedPages = Array.from(extractSelectedPagesSet).sort((a, b) => a - b);
  if (sortedPages.length === 0) return;

  const isPptx = (extractFileType === 'PPTX' || extractFileType === 'PPT');
  const unitTag = isPptx ? 'Slide' : 'Trang';
  const extOut = isPptx ? 'pptx' : 'pdf';
  const pageRangeStr = sortedPages.length === 1 
    ? `${unitTag}_${sortedPages[0]}` 
    : `${unitTag}_${sortedPages[0]}-${sortedPages[sortedPages.length - 1]}`;
  const extractedFileName = `Trich_${cleanSrcName}_${pageRangeStr}.${extOut}`;

  const extractedTextBlocks = [];
  sortedPages.forEach((origPageNum, newIdx) => {
    const newPageNum = newIdx + 1;
    const matchedP = sourcePages.find(p => 
      p.pageNum === origPageNum && (!extractSourceFile || !p.fileName || p.fileName === extractSourceFile.fileName)
    ) || sourcePages.find(p => p.pageNum === origPageNum);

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
    type: isPptx ? "PPTX" : "PDF",
    base64Full: "",
    extractedText: combinedExtractedText,
    status: "processing",
    statusMsg: `Đang trích ${unitTag} (${sortedPages.join(", ")})...`
  };

  state.uploadFilesQueue = [queueItem];
  renderUploadQueueUI();

  try {
    const decoded = await fetchAttachedFileBinary(extractSourceDoc, extractSourceFile?.fileId);
    if (mySession !== state.activeUploadSessionId) return;

    if (decoded && decoded.bytes) {
      if (isPptx) {
        const newPptxBytes = await buildExtractedPptxBytes(decoded.bytes, sortedPages);
        queueItem.size = newPptxBytes.byteLength;
        queueItem.base64Full = uint8ArrayToBase64DataUrl(newPptxBytes, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
      } else if (window.PDFLib) {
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
    }

    queueItem.status = "done";
    queueItem.statusMsg = `Đã trích ${sortedPages.length} ${unitTag} (${sortedPages.join(", ")})`;
  } catch (err) {
    console.error("Lỗi khi cắt bản trích:", err);
    queueItem.status = "done";
    queueItem.statusMsg = `Đã lấy văn bản ${unitTag} trích`;
  }

  renderUploadQueueUI();
}

// Mở cửa sổ Tạo bản trích đa định dạng từ Viewer
window.openCreateExtractModalFromViewer = async () => {
  if (!isAdmin()) return;
  const curDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!curDoc) return;

  const curFile = state.activeViewerFileItem || pdfState.activeViewerFileItem || (curDoc.filesList?.[0] || null);
  const viewerMeta = window.getActiveViewerFormatMeta ? window.getActiveViewerFormatMeta() : {};
  const fType = (curFile?.fileType || viewerMeta.fileType || 'TEXT').toUpperCase();

  state.uploadSessionCounter++;
  state.activeUploadSessionId = state.uploadSessionCounter;
  state.saveAbortRequested = true;
  resetUploadFormFields();

  isExtractModeActive = true;
  extractSourceDoc = curDoc;
  extractSourceFile = curFile;
  extractFileType = fType;
  extractAllExcelSheets = [];
  extractSelectedSheetsSet = new Set();

  const extractSec = document.getElementById('extractModeSection');
  const normalTitleSec = document.getElementById('normalTitleSection');
  const pagesPickerGroup = document.getElementById('extractPagesPickerGroup');
  const customRangeRow = document.getElementById('extractCustomRangeRow');
  const textEditorSec = document.getElementById('extractTextEditorSection');
  const customTextInp = document.getElementById('extractCustomTextInput');
  const step1Label = document.getElementById('extractStep1Label');
  const secHeading = document.getElementById('extractModeSectionHeading');
  const mainHeading = document.getElementById('uploadModalMainHeading');
  const subHeading = document.getElementById('uploadModalSubHeading');
  const badgeEl = document.getElementById('extractSourceDocBadge');
  const mainTitleInp = document.getElementById('extractMainTitleInput');
  const subTitleInp = document.getElementById('extractSubTitleInput');

  if (extractSec) extractSec.classList.remove('hidden');
  if (normalTitleSec) normalTitleSec.classList.add('hidden');
  if (mainHeading) mainHeading.textContent = `✂️ Tạo Bản trích từ: "${curDoc.title}"`;
  if (subHeading) subHeading.textContent = "Kế thừa toàn bộ Hộp khoanh và Ghi chú tương ứng thành 1 tài liệu độc lập";
  if (saveBtn) saveBtn.textContent = "Lưu bản trích độc lập";
  if (mainTitleInp) mainTitleInp.value = `Trích "${curDoc.title}"`;
  if (subTitleInp) subTitleInp.value = "";

  // Cấu hình giao diện khung trích theo đúng loại tệp đang mở
  if (['XLSX', 'XLS', 'CSV'].includes(fType)) {
    extractAllExcelSheets = (viewerMeta.excelSheetNames && viewerMeta.excelSheetNames.length > 0)
      ? [...viewerMeta.excelSheetNames]
      : ["Sheet1"];
    extractSelectedSheetsSet = new Set([extractAllExcelSheets[0]]);
    if (secHeading) secHeading.textContent = "✂️ TRÍCH XUẤT SHEET EXCEL THÀNH TỆP ĐỘC LẬP";
    if (step1Label) step1Label.textContent = "1. Chọn Sheet cần trích xuất:";
    if (pagesPickerGroup) pagesPickerGroup.classList.remove('hidden');
    if (customRangeRow) customRangeRow.classList.add('hidden');
    if (textEditorSec) textEditorSec.classList.add('hidden');
    if (badgeEl) badgeEl.textContent = `Excel: ${curFile?.fileName || curDoc.title} (${extractAllExcelSheets.length} Sheet)`;
  } else if (['PNG', 'JPG', 'JPEG', 'WEBP', 'DOCX', 'DOC', 'TXT', 'TEXT'].includes(fType)) {
    const isImg = ['PNG', 'JPG', 'JPEG', 'WEBP'].includes(fType);
    if (secHeading) secHeading.textContent = isImg
      ? "✂️ TẠO BẢN TRÍCH ẢNH ĐỘC LẬP (GIỮ NGUYÊN HỘP KHOANH & GHI CHÚ)"
      : "✂️ TRÍCH XUẤT NỘI DUNG VĂN BẢN THÀNH TÀI LIỆU ĐỘC LẬP";
    if (pagesPickerGroup) pagesPickerGroup.classList.add('hidden');
    if (textEditorSec) textEditorSec.classList.remove('hidden');
    if (badgeEl) badgeEl.textContent = `Gốc (${fType}): ${curFile?.fileName || curDoc.title}`;

    const activeFileNameLower = (curFile?.fileName || "").trim().toLowerCase();
    const realPages = (curDoc.indexedPages || []).filter(p =>
      !p.isNote && !p.isPageAnnotation && !p.isFileNameBlock && !p.isMetaBlock &&
      (!activeFileNameLower || !p.fileName || p.fileName.trim().toLowerCase() === activeFileNameLower)
    );
    const initialExcerpt = viewerMeta.currentTxtContent || realPages.map(p => (p.rawText || "").trim()).filter(Boolean).join("\n\n");
    if (customTextInp) {
      customTextInp.value = initialExcerpt;
      if (!extractCustomTextBound) {
        extractCustomTextBound = true;
        let tmr = null;
        customTextInp.addEventListener('input', () => {
          if (!isExtractModeActive) return;
          clearTimeout(tmr);
          tmr = setTimeout(() => {
            if (state.uploadFilesQueue[0]) {
              const cleaned = cleanAndNormalizeVietnameseText(customTextInp.value.trim());
              state.uploadFilesQueue[0].extractedText = cleaned;
              if (state.uploadFilesQueue[0].type === "TXT") {
                const bytes = new TextEncoder().encode(cleaned || "(Bản trích văn bản)");
                state.uploadFilesQueue[0].size = bytes.byteLength;
                state.uploadFilesQueue[0].base64Full = uint8ArrayToBase64DataUrl(bytes, "text/plain;charset=utf-8");
              }
              renderUploadQueueUI();
            }
          }, 150);
        });
      }
    }
  } else {
    const isPptx = (fType === 'PPTX' || fType === 'PPT');
    const curPage = parseInt(pdfState.activePdfPage || 1, 10);
    const realContentPages = (curDoc.indexedPages || []).filter(p => !p.isPageAnnotation && !p.isFileNameBlock && !p.isMetaBlock);
    const totalPages = isPptx
      ? (viewerMeta.totalPptxSlides || realContentPages.length || 1)
      : (pdfState.activePdfInstance?.numPages || realContentPages.length || 1);

    extractAnchorPage = Math.max(1, Math.min(curPage, totalPages));
    extractTotalPages = Math.max(1, totalPages);
    extractSelectedPagesSet = new Set([extractAnchorPage]);

    if (secHeading) secHeading.textContent = isPptx
      ? "✂️ TRÍCH XUẤT SLIDE POWERPOINT THÀNH TỆP ĐỘC LẬP"
      : "✂️ TRÍCH XUẤT TRANG PDF THÀNH TÀI LIỆU ĐỘC LẬP";
    if (step1Label) step1Label.textContent = isPptx ? "1. Chọn Slide cần trích xuất:" : "1. Chọn trang cần trích xuất:";
    if (pagesPickerGroup) pagesPickerGroup.classList.remove('hidden');
    if (customRangeRow) customRangeRow.classList.remove('hidden');
    if (textEditorSec) textEditorSec.classList.add('hidden');
    if (badgeEl) badgeEl.textContent = `Gốc: ${curDoc.title} (${extractTotalPages} ${isPptx ? 'Slide' : 'trang'}) • Đang xem: ${isPptx ? 'Slide' : 'Trang'} ${extractAnchorPage}`;
  }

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

// 7. PHÂN TÍCH TIÊU ĐỀ TRANG & XÂY CHỈ MỤC TÌM KIẾM TOÀN DIỆN MỌI VỊ TRÍ
function parsePageOrFileHeader(headerLine, currentContext = null) {
  const line = (headerLine || "").trim();
  if (/^\[Ghi chú văn bản\]/i.test(line)) {
    return { 
      isNote: true, 
      fileName: "Ghi chú văn bản", 
      fileType: "TXT", 
      pageNum: 1, 
      sheetName: "", 
      label: "Ghi chú văn bản", 
      displayLabel: "Ghi chú văn bản" 
    };
  }
  
  const fileMatch = line.match(/^\[Tệp:\s*(.+?)(?:\s+-\s+(Trang\s*(\d+)|Sheet:\s*([^\]]+)))?\s*\]/i);
  if (fileMatch) {
    const fileName = (fileMatch[1] || "").trim();
    const ext = fileName.split('.').pop().toUpperCase();
    let pageNum = 1, sheetName = "";
    if (fileMatch[3]) pageNum = parseInt(fileMatch[3], 10);
    if (fileMatch[4]) sheetName = fileMatch[4].trim();
    const label = sheetName ? `Sheet: ${sheetName}` : (fileMatch[3] ? `Trang ${pageNum}` : fileName);
    return { 
      isNote: false, 
      fileName, 
      fileType: ext, 
      pageNum, 
      sheetName, 
      label, 
      displayLabel: `${fileName} • ${label}` 
    };
  }

  const legMatch = line.match(/^\[(Trang (\d+)|Sheet: ([^\]]+))\]/i);
  if (legMatch) {
    const pageNum = legMatch[2] ? parseInt(legMatch[2], 10) : 1;
    const sheetName = legMatch[3] ? legMatch[3].trim() : "";
    
    const inheritedFileName = (currentContext && !currentContext.isNote) ? currentContext.fileName : "";
    const inheritedFileType = (currentContext && !currentContext.isNote) ? currentContext.fileType : "PDF";
    const label = legMatch[1];
    const displayLabel = inheritedFileName ? `${inheritedFileName} • ${label}` : label;

    return { 
      isNote: false, 
      fileName: inheritedFileName, 
      fileType: inheritedFileType, 
      pageNum, 
      sheetName, 
      label, 
      displayLabel 
    };
  }

  const fallbackFileName = (currentContext && !currentContext.isNote) ? currentContext.fileName : "";
  const fallbackFileType = (currentContext && !currentContext.isNote) ? currentContext.fileType : "TEXT";

  return { 
    isNote: false, 
    fileName: fallbackFileName, 
    fileType: fallbackFileType, 
    pageNum: 1, 
    sheetName: "", 
    label: "Trang 1", 
    displayLabel: "Trang 1" 
  };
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
  let lastIdx = 0;
  let lastMeta = { pageLabel: "Trang 1", displayLabel: "Trang 1", pageNum: 1, sheetName: "", fileName: "", fileType: "TEXT", isNote: false };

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
    lastMeta = parsePageOrFileHeader(m[0], lastMeta);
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

// Xây bộ chỉ mục toàn diện: Nội dung trang + Ghi chú văn bản + Ghi chú theo trang + Tên tệp đính kèm + Tiêu đề/Chủ đề
export function buildFullSearchIndexForDoc(docItem) {
  const basePages = buildPreIndexedPages(docItem.content || "");
  const filesList = Array.isArray(docItem.filesList) ? docItem.filesList : [];
  const annots = Array.isArray(docItem.annotations) ? docItem.annotations : [];

  // 1. Chỉ mục cho tất cả Ghi chú theo trang (📌 cột bên trái)
  annots.forEach((ann) => {
    const noteBody = cleanAndNormalizeVietnameseText(((ann.note || "") + (ann.text ? (" " + ann.text) : "")).trim());
    if (!noteBody) return;
    const pNum = parseInt(ann.pageNum || 1, 10) || 1;
    const matchedFileObj = filesList.find(f =>
      (ann.fileId && f.fileId === ann.fileId) ||
      (ann.fileName && f.fileName && f.fileName.trim() === ann.fileName.trim())
    );
    const annFileName = (ann.fileName || matchedFileObj?.fileName || "").trim();
    const rawNoteText = `Ghi chú Trang ${pNum}: ${noteBody}`;
    const nfcLower = toVietnameseLowerNFC(rawNoteText);
    basePages.push({
      pageLabel: `Ghi chú Trang ${pNum}`,
      displayLabel: annFileName ? `${annFileName} • Ghi chú Trang ${pNum}` : `Ghi chú Trang ${pNum}`,
      pageNum: pNum,
      sheetName: "",
      fileName: annFileName,
      fileId: ann.fileId || matchedFileObj?.fileId || "",
      fileType: "NOTE",
      isNote: false,
      isPageAnnotation: true,
      annotationId: ann.id || "",
      annotationScrollRatio: ann.scrollRatioInPage !== undefined ? ann.scrollRatioInPage : 0.35,
      rawText: rawNoteText,
      nfcLowerText: nfcLower,
      asciiLowerText: removeAccents(rawNoteText),
      length: Math.max(1, nfcLower.length)
    });
  });

  // 2. Chỉ mục cho Tên từng tệp đính kèm (cho phép gõ tên tệp mở thẳng sang tab tệp đó)
  filesList.forEach((f) => {
    const fName = cleanAndNormalizeVietnameseText((f.fileName || "").trim());
    if (!fName) return;
    const cleanNameNoExt = fName.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
    const rawSearchSrc = `${fName} ${cleanNameNoExt}`;
    const nfcLower = toVietnameseLowerNFC(rawSearchSrc);
    basePages.push({
      pageLabel: fName,
      displayLabel: `Tệp: ${fName}`,
      pageNum: 1,
      sheetName: "",
      fileName: fName,
      fileId: f.fileId || "",
      fileType: (f.fileType || "FILE").toUpperCase(),
      isNote: false,
      isFileNameBlock: true,
      rawText: `Tệp đính kèm: ${fName}`,
      nfcLowerText: nfcLower,
      asciiLowerText: removeAccents(rawSearchSrc),
      length: Math.max(1, nfcLower.length)
    });
  });

  // 3. Chỉ mục tổng hợp Tiêu đề + Chủ đề/Thẻ + Danh sách tệp đính kèm
  const docTags = Array.isArray(docItem.tags) && docItem.tags.length > 0
    ? docItem.tags
    : (docItem.tag ? [docItem.tag] : (docItem.category ? [docItem.category] : ["Tài liệu chung"]));

  const titleClean = cleanAndNormalizeVietnameseText(docItem.title || "");
  const allFileNamesSearch = filesList.map(f => {
    const n = (f.fileName || "").trim();
    return `${n} ${n.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ")}`.trim();
  }).join(" | ");

  const metaDisplayText = [
    titleClean ? `Tiêu đề: ${titleClean}` : "",
    docTags.length > 0 ? `Chủ đề: ${docTags.join(", ")}` : "",
    filesList.length > 0 ? `Tệp: ${filesList.map(f => f.fileName).join(", ")}` : ""
  ].filter(Boolean).join(" • ");

  const metaSearchSource = cleanAndNormalizeVietnameseText(
    `${titleClean} ${titleClean.replace(/[_-]+/g, " ")} ${docTags.join(" ")} ${allFileNamesSearch}`
  );
  const metaNfc = toVietnameseLowerNFC(metaSearchSource);
  const metaAscii = removeAccents(metaSearchSource);

  docItem.metaHeaderNfc = metaNfc;
  docItem.metaHeaderAscii = metaAscii;

  basePages.push({
    pageLabel: "Thông tin bài đăng",
    displayLabel: "Tiêu đề / Chủ đề",
    pageNum: 1,
    sheetName: "",
    fileName: filesList[0]?.fileName || "",
    fileId: filesList[0]?.fileId || "",
    fileType: "META",
    isNote: false,
    isMetaBlock: true,
    rawText: metaDisplayText || titleClean,
    nfcLowerText: metaNfc,
    asciiLowerText: metaAscii,
    length: Math.max(1, metaNfc.length)
  });

  return basePages;
}

// Cho phép cập nhật tức thì chỉ mục của 1 bài đăng (vd: ngay sau khi thêm/sửa/xóa ghi chú theo trang)
window.refreshDocSearchIndex = (docItem) => {
  if (!docItem) return;
  docItem.indexedPages = buildFullSearchIndexForDoc(docItem);
  try {
    saveDocsToLocalDb(state.allDocuments);
  } catch (e) {}
  performSearch();
};

// 8. BỘ KIỂM TRA SỨC KHỎE DỮ LIỆU TỰ ĐỘNG
export function runStartupDataHealthCheck() {
  if (!isAdmin() || !errorBox) return;

  const docsMissingText = state.allDocuments.filter(d => {
    const hasAttachedFiles = Array.isArray(d.filesList) && d.filesList.length > 0;
    const textLen = (d.content || "").replace(/\[(Ghi chú văn bản|Tệp:[^\]]+|Trang \d+|Sheet:[^\]]+)\]/gi, "").trim().length;
    return hasAttachedFiles && textLen === 0;
  });

  if (docsMissingText.length === 0) {
    errorBox.classList.add('hidden');
    return;
  }

  errorBox.className = "bg-amber-50 border-2 border-amber-400 text-amber-950 p-3.5 sm:p-4 rounded-xl text-xs space-y-3 shadow-sm";
  errorBox.classList.remove('hidden');

  errorBox.innerHTML = `
    <div class="flex items-start justify-between gap-2 border-b border-amber-200 pb-2">
      <div class="space-y-1">
        <div class="font-extrabold text-xs sm:text-sm text-amber-900 flex items-center gap-1.5">
          <span>🛡️ LÁ CHẮN BẢO VỆ DỮ LIỆU & RÀ SOÁT TÀI LIỆU</span>
        </div>
        <p class="text-[11px] text-amber-800 leading-relaxed">
          Tệp gốc trên đám mây luôn an toàn 100%. Dưới đây là các tài liệu chưa có chữ tra cứu:
        </p>
      </div>
      <button type="button" onclick="document.getElementById('errorBox').classList.add('hidden')" class="text-amber-700 hover:text-amber-950 font-bold text-base px-1.5 cursor-pointer" title="Ẩn cảnh báo này">&times;</button>
    </div>
    <div class="space-y-1.5 pt-1">
      ${docsMissingText.map(d => `
        <div class="flex flex-wrap items-center justify-between gap-2 bg-white/90 border border-amber-300 px-3 py-1.5 rounded-lg">
          <span class="font-bold text-slate-800 truncate max-w-sm sm:max-w-md">📄 ${escapeHtml(d.title)}</span>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="window.openEditPostModal('${d.id}')" class="px-2.5 py-1 rounded bg-[#A51C30] hover:bg-[#801424] text-white font-bold text-[10px] cursor-pointer">✏️ Nhập chữ</button>
          </div>
        </div>
      `).join('')}
    </div>`;
}

// 9. ĐỒNG BỘ TOÀN BỘ DỮ LIỆU: ƯU TIÊN INDEXEDDB CỤC BỘ -> TẢI TRONG 0.02 GIÂY
export async function loadDocuments() {
  if (!auth.currentUser) return;
  if (errorBox) errorBox.classList.add('hidden');

  // TẦNG 1: NẠP TỨC THÌ TỪ INDEXEDDB TRÌNH DUYỆT (0.02 GIÂY)
  try {
    const cachedDocs = await getDocsFromLocalDb();
    if (Array.isArray(cachedDocs) && cachedDocs.length > 0) {
      let sumLengths = 0, countPages = 0;
      const hydratedCached = cachedDocs.map(group => {
        group.content = cleanAndNormalizeVietnameseText(group.content || "");
        group.nfcTitle = toVietnameseLowerNFC(group.title); 
        group.asciiTitle = removeAccents(group.title);
        group.indexedPages = buildFullSearchIndexForDoc(group);
        group.indexedPages.forEach(p => {
          if (!p.isMetaBlock && !p.isFileNameBlock) { sumLengths += p.length; countPages++; }
        });
        return group;
      });

      state.totalPagesGlobal = Math.max(1, countPages);
      state.avgPageLengthGlobal = countPages > 0 ? (sumLengths / countPages) : 1200;
      hydratedCached.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setAllDocuments(hydratedCached);

      if (totalDocsCountBadge) totalDocsCountBadge.textContent = `${state.allDocuments.length}`;
      if (statusBadge) {
        statusBadge.textContent = `Bộ nhớ máy (${state.allDocuments.length} bài)`;
        statusBadge.className = "hidden md:inline-flex items-center text-xs bg-slate-800 text-slate-300 px-3 py-1.5 rounded-full font-semibold border border-slate-700";
      }

      renderFolderTree(); 
      renderTagFilterPills();
      performSearch();
      renderSearchHistoryDatalists();
      renderUploadTagsSelector();
      restoreViewerPositionOnRefresh();
      runStartupDataHealthCheck();
    } else {
      if (statusBadge) statusBadge.textContent = "Đang đồng bộ...";
    }
  } catch (e) {
    console.warn("Lỗi nạp nhanh từ IndexedDB:", e);
  }

  // TẦNG 2: ĐỒNG BỘ NGẦM TỪ FIREBASE ĐÁM MÂY & GHI ĐỆM VÀO INDEXEDDB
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
      group.indexedPages = buildFullSearchIndexForDoc(group);
      group.indexedPages.forEach(p => {
        if (!p.isMetaBlock && !p.isFileNameBlock) { sumLengths += p.length; countPages++; }
      });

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

    saveDocsToLocalDb(loadedDocs);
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
    if (state.allDocuments.length > 0) {
      if (statusBadge) {
        statusBadge.textContent = `Ngoại tuyến (${state.allDocuments.length} bài)`;
        statusBadge.className = "hidden md:inline-flex items-center text-xs bg-amber-950/80 text-amber-300 px-3 py-1.5 rounded-full font-semibold border border-amber-700/60";
      }
    } else {
      if (statusBadge) statusBadge.textContent = "Lỗi kết nối";
      if (errorBox) {
        errorBox.className = "bg-red-50 border border-red-200 text-red-800 p-4 rounded-xl text-xs space-y-1";
        errorBox.classList.remove('hidden');
        errorBox.innerHTML = `<p class="font-bold">Không thể kết nối dữ liệu: ${escapeHtml(err.message)}</p>`;
      }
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

// 10. Hàng đợi tải lên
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
    const isDone = item.status === 'done', isErr = item.status === 'error';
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

    return `
      <div class="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 p-2 rounded-lg border ${charLen === 0 && isDone ? 'border-amber-300 bg-amber-50/20' : 'border-slate-200 bg-white'} text-xs">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          ${getFileBadgeMini(item.type)}
          <span class="font-medium text-slate-800 truncate" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
          <span class="text-[11px] text-slate-400 shrink-0">(${Math.max(1, Math.round((item.size || 0) / 1024))} KB)</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0 ml-auto">
          ${statusBadgeHtml}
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

async function convertPptDataUrlToPdfViaCloud(dataUrl, fileName, mimeType) {
  if (!PPT_TO_PDF_CONVERTER_URL) return null;
  const res = await fetch(PPT_TO_PDF_CONVERTER_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    redirect: "follow",
    body: JSON.stringify({
      base64: dataUrl,
      fileName,
      mimeType: mimeType || "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json || !json.ok || !json.pdfBase64) {
    throw new Error(json?.error || "Không nhận được PDF từ Google Apps Script.");
  }
  return {
    pdfBase64: json.pdfBase64,
    pdfSize: json.pdfSize || Math.round((json.pdfBase64.length * 3) / 4)
  };
}

async function extractDigitalTextFromPdfBytesFast(uint8Bytes) {
  if (!window.pdfjsLib || !uint8Bytes) return "";
  let pdf = null;
  try {
    pdf = await window.pdfjsLib.getDocument({ data: uint8Bytes.slice(0) }).promise;
    let out = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const pageText = cleanAndNormalizeVietnameseText((tc.items || []).map(it => it.str || "").join(" ")).replace(/\s+/g, " ").trim();
      if (pageText) out += `[Trang ${i}]\n${pageText}\n\n`;
    }
    return out.trim();
  } catch (e) {
    return "";
  } finally {
    if (pdf) { try { await pdf.destroy(); } catch (e) {} }
  }
}

if (fileInput) {
  fileInput.addEventListener('change', async (e) => {
    if (!isAdmin()) return;
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    e.target.value = "";

    const mySession = state.activeUploadSessionId;
    const shouldSkipOcr = Boolean(skipFileOcrCheckbox?.checked);

    for (const file of files) {
      let ext = file.name.split('.').pop().toLowerCase();
      const itemObj = {
        fileId: "f_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
        file, name: file.name, size: file.size, type: ext.toUpperCase(),
        base64Full: "", extractedText: "", status: "processing", 
        statusMsg: (ext === 'pptx' || ext === 'ppt')
          ? "Đang chuyển PowerPoint ➔ PDF chuẩn gốc..."
          : (shouldSkipOcr ? "Đang nạp tệp gốc..." : "Đang đọc tệp...")
      };
      state.uploadFilesQueue.push(itemObj);
      renderUploadQueueUI();

      try {
        itemObj.base64Full = await readFileAsDataURL(file);
        if (mySession !== state.activeUploadSessionId) return;

        // TỰ ĐỘNG CHUYỂN POWERPOINT (.PPT / .PPTX) -> PDF CHUẨN GỐC 100% QUA GOOGLE SLIDES
        let convertedPdfBytes = null;
        if (ext === 'pptx' || ext === 'ppt') {
          itemObj.statusMsg = "Đang chuyển PowerPoint ➔ PDF chuẩn gốc...";
          renderUploadQueueUI();
          try {
            const pptMime = ext === 'ppt'
              ? "application/vnd.ms-powerpoint"
              : "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            const converted = await convertPptDataUrlToPdfViaCloud(itemObj.base64Full, file.name, pptMime);
            if (mySession !== state.activeUploadSessionId) return;
            if (converted && converted.pdfBase64) {
              itemObj.base64Full = converted.pdfBase64;
              itemObj.name = file.name.replace(/\.pptx?$/i, ".pdf");
              itemObj.type = "PDF";
              itemObj.size = converted.pdfSize || itemObj.size;
              convertedPdfBytes = base64DataUrlToUint8Array(converted.pdfBase64).bytes;
              ext = 'pdf';
            }
          } catch (convErr) {
            console.warn("Chuyển PowerPoint -> PDF thất bại, dự phòng đọc trực tiếp:", convErr);
            itemObj.statusMsg = `Chuyển PDF lỗi, đang đọc trực tiếp...`;
            renderUploadQueueUI();
          }
        }

        if (shouldSkipOcr) {
          // Riêng PowerPoint vừa chuyển sang PDF: tự lấy nhanh lớp chữ số (0.1s, không chạy OCR) để tìm kiếm được ngay
          if (convertedPdfBytes) {
            itemObj.statusMsg = "Đang trích chữ từ bản PDF vừa chuyển...";
            renderUploadQueueUI();
            itemObj.extractedText = await extractDigitalTextFromPdfBytesFast(convertedPdfBytes);
            if (mySession !== state.activeUploadSessionId) return;
            itemObj.status = "done";
            itemObj.statusMsg = "Đã chuyển PowerPoint ➔ PDF chuẩn gốc";
            discoverSynonymSuggestionsFromText(itemObj.extractedText, `Tệp mới: ${itemObj.name}`);
          } else {
            itemObj.extractedText = "";
            itemObj.status = "done";
            itemObj.statusMsg = "Đã nạp tệp gốc (Bỏ qua OCR)";
          }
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
          const ab = convertedPdfBytes ? convertedPdfBytes.buffer.slice(0) : await file.arrayBuffer();
          textResult = await extractPDFBufferWithSmartOCR(ab, onProgress, () => mySession !== state.activeUploadSessionId);
        } else if (ext === 'pptx') {
          itemObj.statusMsg = "Đang đọc các Slide PowerPoint...";
          renderUploadQueueUI();
          const ab = await file.arrayBuffer();
          textResult = await extractPptxTextFromArrayBuffer(ab);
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
        itemObj.statusMsg = convertedPdfBytes ? "Đã chuyển PowerPoint ➔ PDF chuẩn gốc" : "Hoàn tất";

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
    alert("Vui lòng bấm chuột vào ô và nhấn Ctrl + V để dán!");
  }
};

// ============================================================================
// 10.5. KHUNG "📝 NẠP TEXT" TỰ ĐỘNG LƯU THÀNH 1 TỆP .TXT ĐỘC LẬP
// ============================================================================
function generateNextQuickTextDefaultName() {
  const existingNames = new Set(
    (state.uploadFilesQueue || []).map(f => (f.name || "").trim().toLowerCase())
  );
  let num = 1;
  while (existingNames.has(`văn bản ${num}.txt`)) {
    num++;
  }
  return `Văn bản ${num}.txt`;
}

function syncQuickTextToQueue() {
  const nameInp = document.getElementById('quickTextFileNameInput');
  const contentInp = document.getElementById('quickTextFileContentInput');
  const countEl = document.getElementById('quickTextCharCount');
  const statusEl = document.getElementById('quickTextAutoSaveStatus');
  if (!contentInp) return;

  const rawText = cleanAndNormalizeVietnameseText(contentInp.value || "");
  const trimmedText = rawText.trim();

  if (countEl) countEl.textContent = `${rawText.length.toLocaleString()} ký tự`;

  if (!trimmedText) {
    if (activeQuickTextFileId) {
      state.uploadFilesQueue = state.uploadFilesQueue.filter(f => f.fileId !== activeQuickTextFileId);
      activeQuickTextFileId = null;
      renderUploadQueueUI();
    }
    if (statusEl) {
      statusEl.textContent = "Chưa nhập nội dung";
      statusEl.className = "text-[11px] text-slate-500 font-bold bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md whitespace-nowrap";
    }
    return;
  }

  const rawName = (nameInp ? nameInp.value.trim() : "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  let finalFileName = "";
  if (rawName) {
    finalFileName = rawName.toLowerCase().endsWith(".txt") ? rawName : `${rawName}.txt`;
  } else {
    if (!activeQuickTextAutoName) {
      activeQuickTextAutoName = generateNextQuickTextDefaultName();
    }
    finalFileName = activeQuickTextAutoName;
  }

  const utf8Bytes = new TextEncoder().encode(trimmedText);
  const base64Full = uint8ArrayToBase64DataUrl(utf8Bytes, "text/plain;charset=utf-8");

  let existingItem = activeQuickTextFileId
    ? state.uploadFilesQueue.find(f => f.fileId === activeQuickTextFileId)
    : null;

  if (!existingItem) {
    const newId = "f_txt_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6);
    activeQuickTextFileId = newId;
    existingItem = {
      fileId: newId,
      name: finalFileName,
      size: utf8Bytes.byteLength,
      type: "TXT",
      base64Full,
      extractedText: trimmedText,
      status: "done",
      statusMsg: "Hoàn tất"
    };
    state.uploadFilesQueue.push(existingItem);
  } else {
    existingItem.name = finalFileName;
    existingItem.size = utf8Bytes.byteLength;
    existingItem.base64Full = base64Full;
    existingItem.extractedText = trimmedText;
    existingItem.status = "done";
    existingItem.statusMsg = "Hoàn tất";
  }

  if (statusEl) {
    statusEl.textContent = `✓ Đã lưu tệp: ${finalFileName}`;
    statusEl.className = "text-[11px] text-emerald-700 font-extrabold bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-md whitespace-nowrap";
  }

  renderUploadQueueUI();
}

function scheduleQuickTextAutoSave() {
  const statusEl = document.getElementById('quickTextAutoSaveStatus');
  if (statusEl) {
    statusEl.textContent = "⏳ Đang lưu...";
    statusEl.className = "text-[11px] text-amber-800 font-extrabold bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-md whitespace-nowrap";
  }
  clearTimeout(quickTextAutoSaveTimer);
  quickTextAutoSaveTimer = setTimeout(() => {
    syncQuickTextToQueue();
  }, 150);
}

window.openQuickTextModal = () => {
  if (!isAdmin()) return;
  clearTimeout(quickTextAutoSaveTimer);
  activeQuickTextFileId = null;
  activeQuickTextAutoName = "";

  const m = document.getElementById('quickTextFileModal');
  const nameInp = document.getElementById('quickTextFileNameInput');
  const contentInp = document.getElementById('quickTextFileContentInput');
  const countEl = document.getElementById('quickTextCharCount');
  const statusEl = document.getElementById('quickTextAutoSaveStatus');

  if (nameInp) nameInp.value = "";
  if (contentInp) contentInp.value = "";
  if (countEl) countEl.textContent = "0 ký tự";
  if (statusEl) {
    statusEl.textContent = "Chưa nhập nội dung";
    statusEl.className = "text-[11px] text-slate-500 font-bold bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md whitespace-nowrap";
  }

  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
  setTimeout(() => nameInp?.focus(), 80);
};

window.closeQuickTextModal = () => {
  clearTimeout(quickTextAutoSaveTimer);
  syncQuickTextToQueue();

  const contentInp = document.getElementById('quickTextFileContentInput');
  const nameInp = document.getElementById('quickTextFileNameInput');
  if (contentInp && contentInp.value.trim()) {
    discoverSynonymSuggestionsFromText(
      contentInp.value.trim(),
      `Tệp text: ${nameInp?.value.trim() || activeQuickTextAutoName || 'Văn bản'}`
    );
  }

  activeQuickTextFileId = null;
  activeQuickTextAutoName = "";

  const m = document.getElementById('quickTextFileModal');
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
  renderUploadQueueUI();
};

window.pasteFromClipboardToQuickText = async () => {
  const contentInp = document.getElementById('quickTextFileContentInput');
  if (!contentInp) return;
  try {
    const text = await navigator.clipboard.readText();
    if (!text) { alert("Clipboard đang trống!"); return; }
    const cleaned = cleanAndNormalizeVietnameseText(text);
    contentInp.value = (contentInp.value ? (contentInp.value + "\n\n") : "") + cleaned;
    syncQuickTextToQueue();
  } catch (err) {
    alert("Vui lòng bấm chuột vào ô Nội dung và nhấn Ctrl + V để dán!");
    contentInp.focus();
  }
};

const quickTextNameInpEl = document.getElementById('quickTextFileNameInput');
const quickTextContentInpEl = document.getElementById('quickTextFileContentInput');
if (quickTextNameInpEl) {
  quickTextNameInpEl.addEventListener('input', scheduleQuickTextAutoSave);
}
if (quickTextContentInpEl) {
  quickTextContentInpEl.addEventListener('input', scheduleQuickTextAutoSave);
}

window.triggerUploadTxtImport = () => {
  window.openQuickTextModal();
};

if (docContent) {
  docContent.addEventListener('input', () => { 
    if (charCount) charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`; 
  });
}

// 11. KHUNG NHẬP & SỬA VĂN BẢN RIÊNG CHO TỪNG TỆP
window.openEditAllExtractedTextModal = () => {
  if (!isAdmin()) return;
  const m = document.getElementById('editAllTextModal');
  const container = document.getElementById('editAllFilesListContainer');
  const autoSaveInd = document.getElementById('editAllAutoSaveIndicator');
  const summaryFooter = document.getElementById('editAllFooterSummary');

  if (!container) return;

  if (autoSaveInd) {
    autoSaveInd.textContent = "✓ Đã tự động lưu";
    autoSaveInd.className = "text-[11px] text-emerald-700 font-extrabold bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap";
  }

  if (state.uploadFilesQueue.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2">
        <p class="text-xs text-slate-500 font-medium">Chưa có tệp đính kèm nào được chọn.</p>
      </div>`;
  } else {
    container.innerHTML = state.uploadFilesQueue.map((fItem, fIdx) => {
      const charLen = (fItem.extractedText || "").length;

      return `
        <div class="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
          <div class="bg-slate-100/90 border-b border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <span class="text-xs font-black text-slate-400 w-5">#${fIdx + 1}</span>
              ${getFileBadgeMini(fItem.type)}
              <span class="font-bold text-xs sm:text-sm text-slate-800 truncate" title="${escapeHtml(fItem.name)}">${escapeHtml(fItem.name)}</span>
              <span class="text-[11px] text-slate-400 shrink-0">(${Math.max(1, Math.round((fItem.size || 0) / 1024))} KB)</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span id="charCountBadge_f_${fIdx}" class="text-[11px] font-bold ${charLen > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'} px-2 py-0.5 rounded-md">
                ${charLen.toLocaleString()} ký tự
              </span>
              <button type="button" onclick="window.pasteFromClipboardToFileText(${fIdx})" class="h-6 px-2 rounded bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-[10px] font-semibold cursor-pointer transition">
                📋 Dán text
              </button>
            </div>
          </div>

          <div class="p-2.5 bg-white">
            <textarea id="fileTextarea_${fIdx}" rows="7" placeholder="Nhập nội dung văn bản của tệp [${escapeHtml(fItem.name)}]..." class="w-full border border-slate-300 focus:border-[#A51C30] focus:ring-1 focus:ring-rose-200 rounded-lg p-3 text-xs leading-relaxed font-mono text-slate-900 outline-none resize-y">${escapeHtml(fItem.extractedText || "")}</textarea>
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
          if ((fItem.type || "").toUpperCase() === "TXT") {
            const cleanedTxt = cleanAndNormalizeVietnameseText(ta.value || "").trim();
            const utf8Bytes = new TextEncoder().encode(cleanedTxt);
            fItem.size = utf8Bytes.byteLength;
            fItem.base64Full = uint8ArrayToBase64DataUrl(utf8Bytes, "text/plain;charset=utf-8");
          }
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
    alert("Vui lòng bấm chuột vào ô và nhấn Ctrl + V để dán!");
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

// 12. BỘ CHỌN THẺ PHÂN LOẠI
export function renderUploadTagsSelector() {
  const container = document.getElementById('uploadTagsSelectorList');
  if (!container) return;

  const categoriesList = getUnifiedCategoriesList().filter(c => c !== "Tài liệu chung");

  if (categoriesList.length === 0) {
    container.innerHTML = `<span class="text-xs text-slate-400 italic">Chưa có thẻ riêng nào. Bài đăng sẽ tự động vào "Tài liệu chung".</span>`;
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

// 13. MỞ CỬA SỔ SỬA BÀI ĐĂNG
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

  const fileContentMap = new Map();
  if (item.content && /\[Tệp:/i.test(item.content)) {
    const fileBlocks = item.content.split(/(?=\[Tệp:)/i);
    fileBlocks.forEach(block => {
      const m = block.match(/^\[Tệp:\s*(.+?)\]\s*([\s\S]*)$/i);
      if (m) {
        const nameKey = m[1].trim().toLowerCase();
        const blockText = m[2].trim();
        fileContentMap.set(nameKey, blockText);
      }
    });
  }

  const filesCount = (item.filesList || []).length;

  state.uploadFilesQueue = (item.filesList || []).map((f) => {
    let pTexts = "";
    const fNameLower = (f.fileName || "").trim().toLowerCase();

    if (fileContentMap.has(fNameLower)) {
      pTexts = fileContentMap.get(fNameLower);
    } else {
      const matchedPages = (item.indexedPages || []).filter(p => {
        if (p.isNote || p.isPageAnnotation || p.isFileNameBlock || p.isMetaBlock) return false;
        if (filesCount === 1) return true;
        if (p.fileName && p.fileName.trim().toLowerCase() === fNameLower) return true;
        return false;
      });

      pTexts = matchedPages.map(p => {
        const isPdf = (p.fileType === 'PDF') || ((f.fileType || '').toUpperCase() === 'PDF');
        const tag = p.sheetName ? `[Sheet: ${p.sheetName}]` : (isPdf ? `[Trang ${p.pageNum}]` : '');
        return `${tag}\n${(p.rawText || '').trim()}`.trim();
      }).join("\n\n").trim();
    }

    const hasText = pTexts.length > 0;

    return {
      fileId: f.fileId, 
      name: f.fileName, 
      size: f.fileSize || 0, 
      type: f.fileType || "PDF",
      totalChunks: f.totalChunks || 0,
      base64Full: "", 
      isExisting: true, 
      extractedText: pTexts, 
      status: "done", 
      statusMsg: hasText ? `Đã có văn bản (${pTexts.length.toLocaleString()} ký tự)` : "Chưa có chữ (Chờ nhập tay)"
    };
  });

  renderUploadQueueUI();
  const m = document.getElementById('uploadModal');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
};

function resetUploadFormFields() {
  state.editingPostDocId = null;
  userManualFullTextOverride = null;
  activeQuickTextFileId = null;
  activeQuickTextAutoName = "";
  clearTimeout(quickTextAutoSaveTimer);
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

// 14. BẢO VỆ DỮ LIỆU CŨ TRƯỚC KHI LƯU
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
      `🛡️ CẢNH BÁO BẢO VỆ DỮ LIỆU CŨ:\n\n` +
      `• Bài đăng "${existingDoc.title}" trên đám mây đang có: ${oldLen.toLocaleString()} ký tự.\n` +
      `• Dữ liệu mới chỉ có: ${newLen.toLocaleString()} ký tự.\n\n` +
      `👉 Nhập 1 (Mặc định): Giữ nguyên văn bản cũ, chỉ cập nhật Tên/Thẻ.\n` +
      `👉 Nhập 2: Dừng lưu để kiểm tra lại.\n` +
      `👉 Nhập 3: Thay thế bằng nội dung mới.`,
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

// 15. LƯU BÀI ĐĂNG
if (saveBtn) {
  saveBtn.addEventListener('click', async () => {
    if (!isAdmin()) return;
    let title = docTitle ? docTitle.value.trim() : "";

    if (isExtractModeActive) {
      const mainTitleEl = document.getElementById('extractMainTitleInput');
      const subTitleEl = document.getElementById('extractSubTitleInput');
      let mainTitleVal = (mainTitleEl ? mainTitleEl.value.trim() : "");
      
      if (!mainTitleVal) {
        mainTitleVal = `Trích "${extractSourceDoc?.title || 'Tài liệu'}"`;
      } else if (!mainTitleVal.includes('"') && !mainTitleVal.includes('“')) {
        const cleanInner = mainTitleVal.replace(/^Trích\s*/i, '').trim();
        mainTitleVal = `Trích "${cleanInner}"`;
      }

      const subTitleVal = subTitleEl ? subTitleEl.value.trim() : "";
      if (!subTitleVal) {
        alert("Vui lòng nhập Tựa đề phụ để mô tả bản trích!");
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
      alert("Vui lòng đính kèm tệp hoặc nhập nội dung văn bản!");
      return;
    }

    if (!title) {
      title = state.uploadFilesQueue.length > 0 ? state.uploadFilesQueue[0].name.replace(/\.[^/.]+$/, "") : ("Bài đăng " + new Date().toLocaleDateString('vi-VN'));
    }

    const isEditing = Boolean(state.editingPostDocId && !isExtractModeActive);
    const existingDoc = isEditing ? state.allDocuments.find(x => x.id === state.editingPostDocId) : null;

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

    let finalAnnotations = [];
    let finalDrawings = [];

    if (isExtractModeActive && extractSourceDoc) {
      const isPagedExtract = (extractFileType === 'PDF' || extractFileType === 'PPTX' || extractFileType === 'PPT');
      const sortedPages = Array.from(extractSelectedPagesSet).sort((a, b) => a - b);
      const srcFileId = extractSourceFile?.fileId || "";

      const srcDrawings = Array.isArray(extractSourceDoc.drawings) ? extractSourceDoc.drawings : [];
      finalDrawings = srcDrawings
        .filter(d => {
          if (srcFileId && d.fileId && d.fileId !== srcFileId) return false;
          return isPagedExtract ? sortedPages.includes(d.pageNum) : true;
        })
        .map(d => {
          const newPageNum = isPagedExtract ? (sortedPages.indexOf(d.pageNum) + 1) : 1;
          return {
            ...d,
            id: "drw_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
            pageNum: Math.max(1, newPageNum),
            fileId: null
          };
        });

      const srcAnnots = Array.isArray(extractSourceDoc.annotations) ? extractSourceDoc.annotations : [];
      finalAnnotations = srcAnnots
        .filter(a => {
          if (srcFileId && a.fileId && a.fileId !== srcFileId) return false;
          return isPagedExtract ? sortedPages.includes(a.pageNum) : true;
        })
        .map(a => {
          const newPageNum = isPagedExtract ? (sortedPages.indexOf(a.pageNum) + 1) : 1;
          return {
            ...a,
            id: "pnote_ext_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
            pageNum: Math.max(1, newPageNum),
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
          if (fItem.isExisting && (fItem.type || "").toUpperCase() === "TXT") {
            try {
              const oldSnap = await getDocs(query(fileChunksColRef, where("fileChunkKey", "==", fileChunkKey)));
              for (const oldChunk of oldSnap.docs) {
                await deleteDoc(doc(db, "tai_lieu_file_chunks", oldChunk.id));
              }
            } catch (e) {}
          }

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
          annotations: finalAnnotations,
          drawings: finalDrawings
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
      if (mySaveSessionId === state.activeUploadSessionId) alert("Lỗi khi lưu bài đăng: " + err.message);
    } finally {
      if (mySaveSessionId === state.activeUploadSessionId && saveBtn) { 
        saveBtn.disabled = false; 
        saveBtn.textContent = "Lưu bài đăng"; 
      }
    }
  });
}

// 16. XÓA BÀI ĐĂNG VĨNH VIỄN
window.deleteDocument = async (id) => {
  if (!isAdmin()) return;
  const item = state.allDocuments.find(x => x.id === id); 
  if (!item) return;
  if (!confirm(`⚠️ XÁC NHẬN XÓA VĨNH VIỄN:\nBạn có chắc muốn xóa vĩnh viễn bài đăng "${item.title}" và toàn bộ tệp đính kèm không?`)) return;
  try {
    for (const docId of (item.allDocIds || [id])) {
      await deleteDoc(doc(db, "tai_lieu_trien_khai", docId));
      deleteDocFromLocalDb(docId);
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

// 17. CÁC HÀM QUẢN TRỊ TRỰC TIẾP TỪ BÊN TRONG VIEWER
window.editCurrentViewerDoc = () => {
  if (!isAdmin()) return;
  const curDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!curDoc) return;
  window.openEditPostModal(curDoc.id);
};

window.moveCurrentViewerDoc = () => {
  if (!isAdmin()) return;
  const curDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!curDoc) return;
  window.openMoveModal(curDoc.id);
};

window.deleteCurrentViewerDoc = async () => {
  if (!isAdmin()) return;
  const curDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!curDoc) return;
  const docId = curDoc.id;
  await window.deleteDocument(docId);
  if (window.closeViewerModal) window.closeViewerModal();
};

applyRolePermissionsUI();
setupTextSelectionListener();
