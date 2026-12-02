// ==========================================
// BỘ ĐIỀU KHIỂN TRUNG TÂM (APP CONTROLLER)
// ==========================================
import { 
  app, auth, db, colRef, fileChunksColRef, folderConfigDocRef,
  binaryCache, pdfDocumentCache, MAX_TEXT_CHARS, MAX_BASE64_CHARS,
  BM25_K1, BM25_B, PROXIMITY_CLOSE_WORDS, safeGetLocal, safeSetLocal,
  cleanAndNormalizeVietnameseText, toVietnameseLowerNFC, removeAccents,
  escapeHtml, escapeRegExp, extractCleanTextFromExcelWorkbook, base64DataUrlToUint8Array,
  signInWithEmailAndPassword, signOut, onAuthStateChanged,
  addDoc, getDocs, getDoc, setDoc, deleteDoc, doc, updateDoc,
  query, where, serverTimestamp
} from "./config.js";

import { 
  buildPhraseMatcher, parseSearchBoxQuery, findTermOccurrencesInPage,
  findBestProximityCluster, computeProximityPageScore,
  highlightBothKeywordsInPlainText, highlightDomElementNodes, debounce
} from "./search-engine.js";

import { 
  pdfState, computeOptimalInitialPdfScale, buildContinuousPdfPagesLayout,
  renderSinglePdfPageSlot, cleanupContinuousPdfObserver, applyLivePdfSlotsScale,
  scheduleSharpPdfReRenderAtCurrentScale, extractPDFBufferWithSmartOCR,
  extractImageFileWithSuperOCR, readFileAsDataURL
} from "./pdf-engine.js";

// 1. Khởi tạo biến trạng thái toàn cục
let allDocuments = [], avgPageLengthGlobal = 1200, totalPagesGlobal = 1;
let customFolders = ["Tài liệu chung", "Quy trình nghiệp vụ", "Công văn - Triển khai"];
let openFoldersState = new Set(customFolders), currentSelectedFolder = "ALL", selectedDocIdInTree = null, docIdPendingMove = null;
let isMobileTreeCollapsed = false, ocrReviewFilter = 'pending';
let currentSearchMatchedDocsMap = new Map();

let uploadFilesQueue = [];
let editingPostDocId = null;
let uploadSessionCounter = 0, activeUploadSessionId = 0, saveAbortRequested = false;

let activeViewerBlobUrls = [];
let activeViewerDoc = null, activeViewerFileItem = null;
let activeDocZoom = 1.0, isRawTextMode = false;
let isSideBySideOpen = false, sideEditorMode = 'page', lastLoadedSidePageText = "", lastLoadedSidePageNum = 1, pendingAutoMarkReviewedOnSave = false;
let activeRankedMatchedPages = [];

// Trạng thái bôi đen văn bản để Highlight & Note
let selectedAnnotationState = null;

// 2. Tham chiếu các phần tử giao diện
const fileInput = document.getElementById('fileInput'), docTitle = document.getElementById('docTitle'), docContent = document.getElementById('docContent');
const charCount = document.getElementById('charCount'), saveBtn = document.getElementById('saveBtn');
const searchInput1 = document.getElementById('searchInput1'), searchInput2 = document.getElementById('searchInput2');
const clearBtn1 = document.getElementById('clearBtn1'), clearBtn2 = document.getElementById('clearBtn2'), clearAllSearchBtn = document.getElementById('clearAllSearchBtn');
const resultsList = document.getElementById('resultsList'), resultCount = document.getElementById('resultCount'), statusBadge = document.getElementById('statusBadge');
const errorBox = document.getElementById('errorBox'), reloadBtn = document.getElementById('reloadBtn'), folderTreeContainer = document.getElementById('folderTreeContainer');
const treeFilterInput = document.getElementById('treeFilterInput'), docCategorySelect = document.getElementById('docCategorySelect');
const activeFolderHeading = document.getElementById('activeFolderHeading'), totalDocsCountBadge = document.getElementById('totalDocsCountBadge'), viewerScrollEl = document.getElementById('viewerScrollContainer');

document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

// 3. Phân quyền người dùng (Admin / User)
let currentUserRole = null;
function isAdmin() { return Boolean(auth.currentUser && currentUserRole === 'admin'); }

function applyRolePermissionsUI() {
  const loginOverlay = document.getElementById('loginOverlay'), roleBadge = document.getElementById('userRoleBadge');
  const headerUploadBtn = document.getElementById('headerUploadBtn'), headerOcrReviewBtn = document.getElementById('headerOcrReviewBtn');
  const btnCreateFolderMain = document.getElementById('btnCreateFolderMain'), treeFooterHint = document.getElementById('treeFooterHint');
  const sideBySideBtn = document.getElementById('sideBySideBtn'), switchModeBtn = document.getElementById('switchModeBtn'), sidePane = document.getElementById('sideBySideEditorPane');
  const viewerEditPostBtn = document.getElementById('viewerEditPostBtn');

  if (!auth.currentUser || !currentUserRole) {
    loginOverlay.classList.remove('hidden'); loginOverlay.classList.add('flex');
    return;
  }
  loginOverlay.classList.add('hidden'); loginOverlay.classList.remove('flex');

  if (isAdmin()) {
    roleBadge.textContent = "👑 Admin";
    roleBadge.className = "inline-flex items-center text-[11px] sm:text-xs bg-amber-500/20 text-amber-300 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-bold border border-amber-500/40";
    headerUploadBtn.classList.remove('hidden'); headerUploadBtn.classList.add('flex');
    headerOcrReviewBtn.classList.remove('hidden'); headerOcrReviewBtn.classList.add('flex');
    btnCreateFolderMain.classList.remove('hidden');
    treeFooterHint.textContent = "Kéo thả tên bài đăng vào thư mục để di chuyển";
    sideBySideBtn.classList.remove('hidden'); switchModeBtn.classList.remove('hidden');
    if (viewerEditPostBtn) viewerEditPostBtn.classList.remove('hidden');
    updatePendingOcrReviewBadge();
  } else {
    roleBadge.textContent = "👤 User";
    roleBadge.className = "inline-flex items-center text-[11px] sm:text-xs bg-slate-800 text-sky-300 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-bold border border-slate-700";
    headerUploadBtn.classList.add('hidden'); headerUploadBtn.classList.remove('flex');
    headerOcrReviewBtn.classList.add('hidden'); headerOcrReviewBtn.classList.remove('flex');
    btnCreateFolderMain.classList.add('hidden');
    treeFooterHint.textContent = "Chọn thư mục hoặc nhấn vào bài đăng để xem";
    sideBySideBtn.classList.add('hidden'); switchModeBtn.classList.add('hidden');
    if (viewerEditPostBtn) viewerEditPostBtn.classList.add('hidden');
    isSideBySideOpen = false; sidePane.classList.add('hidden'); sidePane.classList.remove('flex');
    window.closeOcrReviewModal();
  }
  renderFolderTree(); performSearch();
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    currentUserRole = null; allDocuments = []; currentSearchMatchedDocsMap.clear();
    binaryCache.clear(); pdfDocumentCache.clear();
    totalDocsCountBadge.textContent = "0"; statusBadge.textContent = "Chưa đăng nhập";
    statusBadge.className = "hidden md:inline-flex items-center text-xs bg-slate-800 text-slate-300 px-3 py-1.5 rounded-full font-medium border border-slate-700";
    resultsList.innerHTML = ""; folderTreeContainer.innerHTML = `<div class="text-xs text-slate-400 italic text-center py-10">Vui lòng đăng nhập để tải danh mục...</div>`;
    applyRolePermissionsUI(); return;
  }
  let resolvedRole = 'user';
  if ((user.email || "").toLowerCase() === 'admin@tailieu.local') resolvedRole = 'admin';
  else {
    try {
      const roleSnap = await getDoc(doc(db, "tai_lieu_roles", user.uid));
      if (roleSnap.exists() && roleSnap.data()?.role === 'admin') resolvedRole = 'admin';
    } catch (err) {}
  }
  currentUserRole = resolvedRole;
  applyRolePermissionsUI();
  await loadDocuments();
});

window.handleLoginSubmit = async (e) => {
  e.preventDefault();
  const rawUser = (document.getElementById('loginUsername').value || "").trim();
  const password = document.getElementById('loginPassword').value || "";
  const errBox = document.getElementById('loginErrorBox'), submitBtn = document.getElementById('loginSubmitBtn');
  if (!rawUser || !password) return;

  const email = rawUser.includes('@') ? rawUser : `${rawUser.toLowerCase()}@tailieu.local`;
  errBox.classList.add('hidden'); submitBtn.disabled = true; submitBtn.textContent = "Đang xác thực...";

  try {
    await signInWithEmailAndPassword(auth, email, password);
    document.getElementById('loginPassword').value = "";
  } catch (err) {
    errBox.textContent = `Sai tên đăng nhập/mật khẩu hoặc tài khoản chưa kích hoạt (${err.code || err.message})`;
    errBox.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false; submitBtn.textContent = "Đăng nhập";
  }
};

window.handleLogout = async () => {
  window.closeViewerModal(); window.closeOcrReviewModal(); await window.closeUploadModal(); window.closeMoveModal(); window.closeEditAllTextModal();
  document.getElementById('loginUsername').value = ""; document.getElementById('loginPassword').value = "";
  document.getElementById('loginErrorBox').classList.add('hidden'); errorBox.classList.add('hidden');
  try { await signOut(auth); } catch (err) {}
};

// 4. Lịch sử tìm kiếm & Gợi ý tự động (Autocomplete)
function renderSearchHistoryDatalists() {
  try {
    const h1 = JSON.parse(safeGetLocal('search_history_kw1') || '[]');
    const h2 = JSON.parse(safeGetLocal('search_history_kw2') || '[]');
    const dl1 = document.getElementById('searchHistoryList1');
    const dl2 = document.getElementById('searchHistoryList2');
    if (dl1) dl1.innerHTML = h1.map(val => `<option value="${escapeHtml(val)}"></option>`).join('');
    if (dl2) dl2.innerHTML = h2.map(val => `<option value="${escapeHtml(val)}"></option>`).join('');
  } catch (e) {}
}

function saveSearchTermToHistory(boxNum, term) {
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

// 5. Phân tích trang & Sửa triệt để lỗi tên tệp có dấu gạch ngang UUID
function isPdfOrImageDoc(d) {
  const types = (d?.filesList || []).map(f => (f.fileType || "").toUpperCase());
  if (types.some(t => ['PDF', 'PNG', 'JPG', 'JPEG', 'WEBP'].includes(t))) return true;
  return ['PDF', 'PNG', 'JPG', 'JPEG', 'WEBP'].includes((d?.fileType || "").toUpperCase());
}

function updatePendingOcrReviewBadge() {
  const badge = document.getElementById('pendingOcrReviewBadge');
  if (badge) badge.textContent = `${allDocuments.filter(d => isPdfOrImageDoc(d) && !d.textReviewed).length}`;
}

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

function buildPreIndexedPages(fullText) {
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

function buildFormattedFullDocumentText(docItem) {
  const pages = docItem?.indexedPages || [];
  if (pages.length === 0) return docItem?.content || "";
  return pages.map(p => {
    let tag = `[Trang ${p.pageNum}]`;
    if (p.isNote) tag = `[Ghi chú văn bản]`;
    else if (p.fileName) {
      tag = p.sheetName ? `[Tệp: ${p.fileName} - Sheet: ${p.sheetName}]` : (p.fileType === 'PDF' ? `[Tệp: ${p.fileName} - Trang ${p.pageNum}]` : `[Tệp: ${p.fileName}]`);
    } else if (p.sheetName) tag = `[Sheet: ${p.sheetName}]`;
    return `${tag}\n${(p.rawText || "").trim()}`;
  }).join("\n\n");
}

async function loadDocuments() {
  if (!auth.currentUser) return;
  statusBadge.textContent = "Đang đồng bộ..."; errorBox.classList.add('hidden');
  try {
    const localSaved = safeGetLocal('my_custom_folders_v42');
    if (localSaved) { try { customFolders = JSON.parse(localSaved); } catch (e) {} }
    const [snapshotRes, folderSnapRes] = await Promise.allSettled([getDocs(colRef), getDoc(folderConfigDocRef)]);
    if (snapshotRes.status === 'rejected') throw snapshotRes.reason;
    if (folderSnapRes.status === 'fulfilled' && folderSnapRes.value.exists()) {
      const cloudFolders = folderSnapRes.value.data()?.folders;
      if (Array.isArray(cloudFolders) && cloudFolders.length > 0) cloudFolders.forEach(cf => { if (cf && !customFolders.includes(cf)) customFolders.push(cf); });
    }

    const rawDocs = snapshotRes.value.docs.map(d => ({ id: d.id, ...d.data() })), groupedMap = new Map();
    rawDocs.forEach(item => {
      const cleanTitle = (item.title || "").replace(/\s*\(Phần \d+\/\d+\)$/i, "").trim();
      const partMatch = (item.title || "").match(/\(Phần (\d+)\/(\d+)\)$/i);
      const inferredPartIdx = item.partIndex !== undefined ? item.partIndex : (partMatch ? parseInt(partMatch[1], 10) - 1 : 0);
      const groupKey = item.docGroupId || `${cleanTitle}__${item.fileName || ''}__${item.createdAt || ''}`;
      
      if (!groupedMap.has(groupKey)) {
        let filesList = Array.isArray(item.filesList) ? item.filesList : [];
        if (filesList.length === 0 && (item.fileName || item.fileData || item.hasChunkedFile)) {
          filesList.push({
            fileId: 'file_legacy', fileName: item.fileName || "Tệp gốc", fileType: item.fileType || "PDF",
            fileSize: item.fileSize || 0, hasChunkedFile: Boolean(item.hasChunkedFile), fileData: item.fileData || null
          });
        }
        groupedMap.set(groupKey, {
          ...item, title: cleanTitle, category: item.category || "Tài liệu chung",
          textReviewed: Boolean(item.textReviewed), textReviewedAt: item.textReviewedAt || null,
          allDocIds: [item.id], parts: [{ index: inferredPartIdx, text: item.content || "" }], 
          filesList,
          annotations: Array.isArray(item.annotations) ? item.annotations : [],
          drawings: Array.isArray(item.drawings) ? item.drawings : []
        });
      } else {
        const ex = groupedMap.get(groupKey);
        ex.allDocIds.push(item.id); ex.parts.push({ index: inferredPartIdx, text: item.content || "" });
        if (item.hasChunkedFile) ex.hasChunkedFile = true;
        if (item.fileData) ex.fileData = item.fileData;
        if (item.docGroupId) ex.docGroupId = item.docGroupId;
        if (item.indexVersion) ex.indexVersion = item.indexVersion;
        if (item.textReviewed) ex.textReviewed = true;
        if (item.textReviewedAt) ex.textReviewedAt = item.textReviewedAt;
        if (Array.isArray(item.filesList) && item.filesList.length > 0) ex.filesList = item.filesList;
        if (Array.isArray(item.annotations) && item.annotations.length > 0) ex.annotations = item.annotations;
        if (Array.isArray(item.drawings) && item.drawings.length > 0) ex.drawings = item.drawings;
      }
    });

    let sumLengths = 0, countPages = 0;
    allDocuments = Array.from(groupedMap.values()).map(group => {
      group.parts.sort((a, b) => a.index - b.index);
      group.content = cleanAndNormalizeVietnameseText(group.parts.map(p => p.text).join("\n"));
      group.nfcTitle = toVietnameseLowerNFC(group.title); group.asciiTitle = removeAccents(group.title);
      group.indexedPages = buildPreIndexedPages(group.content);
      group.indexedPages.forEach(p => { sumLengths += p.length; countPages++; });
      if (group.category && !customFolders.includes(group.category)) customFolders.push(group.category);
      openFoldersState.add(group.category);
      return group;
    });

    totalPagesGlobal = Math.max(1, countPages);
    avgPageLengthGlobal = countPages > 0 ? (sumLengths / countPages) : 1200;
    allDocuments.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    if (customFolders.length === 0) customFolders = ["Tài liệu chung"];
    customFolders.forEach(f => openFoldersState.add(f));
    safeSetLocal('my_custom_folders_v42', JSON.stringify(customFolders));

    totalDocsCountBadge.textContent = `${allDocuments.length}`;
    statusBadge.textContent = `Đã đồng bộ (${allDocuments.length} bài đăng)`;
    statusBadge.className = "hidden md:inline-flex items-center text-xs bg-emerald-950/80 text-emerald-300 px-3 py-1.5 rounded-full font-semibold border border-emerald-700/60";

    if (isAdmin()) {
      updatePendingOcrReviewBadge();
      if (!document.getElementById('ocrReviewModal').classList.contains('hidden')) window.renderOcrReviewList();
    }
    renderFolderTree(); performSearch();
    renderSearchHistoryDatalists();
    restoreViewerPositionOnRefresh();

  } catch (err) {
    statusBadge.textContent = "Lỗi kết nối";
    errorBox.classList.remove('hidden');
    errorBox.innerHTML = `<p class="font-bold">Không thể kết nối dữ liệu: ${escapeHtml(err.message)}</p>`;
  }
}

reloadBtn.addEventListener('click', loadDocuments);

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
      const found = allDocuments.find(d => d.id === targetDocId || d.docGroupId === targetDocId);
      if (found) {
        window.openOriginalAtPage(found.id, targetPage, targetFile);
      }
    }
  } catch (e) {}
}

// 6. Cây thư mục và danh mục
function getFileBadgeMini(fileType) {
  const t = (fileType || "TXT").toUpperCase();
  if (t === 'PDF') return `<span class="text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.2 rounded shrink-0">PDF</span>`;
  if (['DOCX', 'DOC'].includes(t)) return `<span class="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.2 rounded shrink-0">WORD</span>`;
  if (['XLSX', 'XLS', 'CSV'].includes(t)) return `<span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded shrink-0">EXCEL</span>`;
  if (['PNG', 'JPG', 'JPEG', 'WEBP'].includes(t)) return `<span class="text-[10px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-1.5 py-0.2 rounded shrink-0">ẢNH</span>`;
  return `<span class="text-[10px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded shrink-0">TXT</span>`;
}

function renderPostFilesBadgePills(filesList) {
  if (!Array.isArray(filesList) || filesList.length === 0) return `<span class="text-[10px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded shrink-0">TEXT</span>`;
  if (filesList.length === 1) return getFileBadgeMini(filesList[0].fileType);
  return `<span class="text-[10px] font-extrabold text-sky-800 bg-sky-100 border border-sky-200 px-1.5 py-0.2 rounded shrink-0">📎 ${filesList.length} tệp</span>`;
}

function renderFolderTree() {
  if (!auth.currentUser) return;
  const filterMatcher = buildPhraseMatcher(treeFilterInput.value.trim()), isSearchingActive = currentSearchMatchedDocsMap.size > 0, adminMode = isAdmin();
  let html = "";

  customFolders.forEach((folderName, fIndex) => {
    const docsInFolder = allDocuments.filter(d => {
      if ((d.category || "Tài liệu chung") !== folderName) return false;
      if (!filterMatcher) return true;
      const titleTarget = filterMatcher.isAccented ? d.nfcTitle : d.asciiTitle;
      const filesTarget = (d.filesList || []).map(f => filterMatcher.isAccented ? toVietnameseLowerNFC(f.fileName) : removeAccents(f.fileName)).join(" ");
      const rx = new RegExp(filterMatcher.regex.source, 'iu');
      return rx.test(titleTarget) || rx.test(filesTarget) || titleTarget.includes(filterMatcher.targetPhrase) || filesTarget.includes(filterMatcher.targetPhrase);
    });
    if (filterMatcher && docsInFolder.length === 0) return;

    const matchedDocsInThisFolder = docsInFolder.filter(d => currentSearchMatchedDocsMap.has(d.id)), hasSearchMatchInFolder = matchedDocsInThisFolder.length > 0;
    const isOpen = openFoldersState.has(folderName) || Boolean(filterMatcher) || hasSearchMatchInFolder, isSelected = currentSelectedFolder === folderName;
    const folderBorderClass = hasSearchMatchInFolder ? 'border-amber-400 bg-amber-50/25 shadow-sm ring-1 ring-amber-200/70' : (isSelected ? 'border-sky-500 bg-sky-50/30 shadow-sm' : 'border-slate-200 bg-white');
    const dragEventsHtml = adminMode ? `ondragover="window.onFolderDragOver(event, this)" ondragleave="window.onFolderDragLeave(event, this)" ondrop="window.onFolderDropByIdx(event, this, ${fIndex})"` : ``;

    html += `
      <div class="rounded-lg border ${folderBorderClass} overflow-hidden transition" data-folder-idx="${fIndex}" ${dragEventsHtml}>
        <div class="flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-50 transition" onclick="window.clickFolderHeaderByIdx(${fIndex})">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <span class="text-[10px] text-slate-400 w-3">${isOpen ? '▼' : '▶'}</span>
            <span class="font-bold text-xs sm:text-sm ${hasSearchMatchInFolder ? 'text-amber-900' : (isSelected ? 'text-sky-800' : 'text-slate-800')} truncate">${escapeHtml(folderName)}</span>
          </div>
          <div class="flex items-center gap-1 shrink-0" onclick="event.stopPropagation()">
            ${hasSearchMatchInFolder ? `<span class="text-[10px] font-extrabold bg-amber-200/90 text-amber-950 px-2 py-0.5 rounded-full">${matchedDocsInThisFolder.length} khớp</span>` : ''}
            <span class="text-[11px] font-bold ${docsInFolder.length > 0 ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-400'} px-2 py-0.5 rounded-full">${docsInFolder.length}</span>
            ${adminMode ? `<button type="button" onclick="window.promptRenameFolderByIdx(${fIndex})" class="text-slate-400 hover:text-sky-700 text-xs px-1.5 py-0.5 rounded hover:bg-slate-100 cursor-pointer">Sửa</button><button type="button" onclick="window.promptDeleteFolderByIdx(${fIndex})" class="text-slate-400 hover:text-red-600 text-xs px-1.5 py-0.5 rounded hover:bg-red-50 cursor-pointer">Xóa</button>` : ''}
          </div>
        </div>
        ${isOpen ? `<div class="border-t border-slate-100 bg-slate-50/50 pl-3 sm:pl-4 pr-2 py-1.5 space-y-1">
          ${docsInFolder.length === 0 ? `<div class="text-xs text-slate-400 italic py-1.5 pl-2">Chưa có bài đăng nào trong thư mục này</div>` : docsInFolder.map(d => {
            const isSelectedDoc = selectedDocIdInTree === d.id, matchMeta = currentSearchMatchedDocsMap.get(d.id);
            let docItemStyle = 'hover:bg-white hover:shadow-sm text-slate-700 border border-transparent';
            if (matchMeta) docItemStyle = matchMeta.isFuzzy ? 'bg-purple-50/90 text-purple-950 font-bold border border-purple-300 shadow-sm' : 'bg-amber-50/95 text-slate-900 font-bold border border-amber-300 shadow-sm';
            else if (isSelectedDoc) docItemStyle = 'bg-sky-100/80 text-sky-950 font-semibold border border-sky-300';
            else if (isSearchingActive) docItemStyle = 'opacity-55 hover:opacity-100 hover:bg-white text-slate-600 border border-transparent';
            const targetOpenPage = matchMeta ? matchMeta.firstPageNum : 1;
            const targetFileId = matchMeta ? matchMeta.firstFileId : null;
            const dragItemHtml = adminMode ? `draggable="true" ondragstart="window.onDocDragStart(event, '${d.id}')"` : ``;
            return `<div ${dragItemHtml} onclick="window.clickFileInTree('${d.id}', ${targetOpenPage}, '${targetFileId || ''}')" class="group flex items-center justify-between gap-2 px-2 sm:px-2.5 py-2 sm:py-1.5 rounded-md cursor-pointer text-xs transition ${docItemStyle}">
              <div class="flex items-center gap-2 min-w-0 flex-1">${renderPostFilesBadgePills(d.filesList)}<span class="truncate">${escapeHtml(d.title)}</span></div>
              <div class="flex items-center gap-1 shrink-0">
                ${matchMeta ? `<span class="text-[10px] font-extrabold ${matchMeta.isFuzzy ? 'bg-purple-200 text-purple-900' : 'bg-amber-200/90 text-amber-950'} px-1.5 py-0.5 rounded shrink-0">${matchMeta.pageCount} vị trí</span>` : ''}
                ${adminMode ? `<div class="flex lg:hidden lg:group-hover:flex items-center gap-1" onclick="event.stopPropagation()">
                  <button type="button" onclick="window.openEditPostModal('${d.id}')" class="text-[11px] text-slate-600 hover:text-sky-700 bg-slate-100 hover:bg-sky-50 px-1.5 py-0.5 rounded font-medium cursor-pointer" title="Chỉnh sửa bài đăng">Sửa</button>
                  <button type="button" onclick="window.openMoveModal('${d.id}')" class="text-[11px] text-slate-500 hover:text-sky-700 bg-slate-100 hover:bg-sky-50 px-1.5 py-0.5 rounded font-medium cursor-pointer">Chuyển</button>
                  <button type="button" onclick="window.deleteDocument('${d.id}')" class="text-[11px] text-slate-400 hover:text-red-600 bg-slate-100 hover:bg-red-50 px-1.5 py-0.5 rounded font-bold cursor-pointer">✕</button>
                </div>` : ''}
              </div>
            </div>`;
          }).join('')}
        </div>` : ''}
      </div>`;
  });
  folderTreeContainer.innerHTML = html || `<div class="text-xs text-slate-400 italic text-center py-8">Không tìm thấy bài đăng phù hợp.</div>`;
}

treeFilterInput.addEventListener('input', renderFolderTree);
window.clickFolderHeaderByIdx = (fIdx) => { const f = customFolders[fIdx]; if (!f) return; if (openFoldersState.has(f) && currentSelectedFolder === f) openFoldersState.delete(f); else openFoldersState.add(f); window.selectFolder(f); };
window.selectFolder = (folderName) => {
  currentSelectedFolder = folderName;
  const btnAll = document.getElementById('btnFolderAll');
  if (btnAll) btnAll.className = folderName === 'ALL' ? 'font-extrabold text-sky-700 underline cursor-pointer py-0.5' : 'font-semibold text-slate-600 hover:text-sky-700 hover:underline cursor-pointer py-0.5';
  activeFolderHeading.textContent = folderName === 'ALL' ? 'Phạm vi tra cứu: Tất cả thư mục • Tự động gợi ý từ khóa & ưu tiên vị trí kết hợp gần nhau' : `Phạm vi tra cứu: Thư mục "${folderName}" • Tự động gợi ý từ khóa & ưu tiên vị trí kết hợp gần nhau`;
  performSearch();
};
window.expandAllFolders = (expand) => { if (expand) customFolders.forEach(f => openFoldersState.add(f)); else openFoldersState.clear(); renderFolderTree(); };
window.clickFileInTree = (docId, targetPage = 1, targetFileId = null) => { selectedDocIdInTree = docId; renderFolderTree(); window.openOriginalAtPage(docId, targetPage, targetFileId); };
window.onDocDragStart = (e, docId) => { if (isAdmin()) e.dataTransfer.setData("text/plain", docId); };
window.onFolderDragOver = (e, el) => { if (isAdmin()) { e.preventDefault(); el.classList.add('folder-drop-hover'); } };
window.onFolderDragLeave = (e, el) => el.classList.remove('folder-drop-hover');
window.onFolderDropByIdx = async (e, el, fIdx) => { if (!isAdmin()) return; e.preventDefault(); el.classList.remove('folder-drop-hover'); const t = customFolders[fIdx], d = e.dataTransfer.getData("text/plain"); if (d && t) await executeMoveDocument(d, t); };

window.promptCreateFolder = async (fromUploadModal = false, fromMoveModal = false) => {
  if (!isAdmin()) return;
  const name = prompt("Nhập tên thư mục mới:"); if (!name || !name.trim()) return;
  const cleanName = name.trim();
  if (!customFolders.includes(cleanName)) { customFolders.push(cleanName); openFoldersState.add(cleanName); await setDoc(folderConfigDocRef, { folders: customFolders, updatedAt: Date.now() }, { merge: true }); safeSetLocal('my_custom_folders_v42', JSON.stringify(customFolders)); }
  renderFolderTree();
  if (fromUploadModal) updateUploadFolderDropdown(cleanName);
  if (fromMoveModal) updateMoveFolderDropdown(cleanName);
};

window.promptRenameFolderByIdx = async (fIdx) => {
  if (!isAdmin()) return;
  const oldName = customFolders[fIdx]; if (!oldName) return;
  const name = prompt(`Đổi tên thư mục "${oldName}" thành:`, oldName);
  if (!name || !name.trim() || name.trim() === oldName) return;
  const newName = name.trim();
  if (customFolders.includes(newName)) { alert("Tên thư mục này đã tồn tại!"); return; }
  customFolders[fIdx] = newName; openFoldersState.add(newName);
  await setDoc(folderConfigDocRef, { folders: customFolders, updatedAt: Date.now() }, { merge: true }); safeSetLocal('my_custom_folders_v42', JSON.stringify(customFolders));
  for (const d of allDocuments.filter(d => (d.category || "Tài liệu chung") === oldName)) {
    for (const idItem of (d.allDocIds || [id])) await updateDoc(doc(db, "tai_lieu_trien_khai", idItem), { category: newName });
  }
  if (currentSelectedFolder === oldName) currentSelectedFolder = newName;
  await loadDocuments();
};

window.promptDeleteFolderByIdx = async (fIdx) => {
  if (!isAdmin()) return;
  const folderName = customFolders[fIdx]; if (!folderName) return;
  const docsInFolder = allDocuments.filter(d => (d.category || "Tài liệu chung") === folderName);
  if (docsInFolder.length > 0) { alert(`Thư mục "${folderName}" đang chứa ${docsInFolder.length} bài đăng. Vui lòng chuyển đi trước!`); return; }
  if (customFolders.length <= 1) { alert("Cần giữ lại ít nhất 1 thư mục!"); return; }
  if (!confirm(`Bạn có chắc muốn xóa thư mục "${folderName}"?`)) return;
  customFolders.splice(fIdx, 1);
  await setDoc(folderConfigDocRef, { folders: customFolders, updatedAt: Date.now() }, { merge: true }); safeSetLocal('my_custom_folders_v42', JSON.stringify(customFolders));
  if (currentSelectedFolder === folderName) currentSelectedFolder = "ALL";
  renderFolderTree(); performSearch();
};

function updateMoveFolderDropdown(selectedVal) {
  const sel = document.getElementById('moveTargetSelect');
  sel.innerHTML = customFolders.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  if (selectedVal && customFolders.includes(selectedVal)) sel.value = selectedVal;
}

window.openMoveModal = (docId) => {
  if (!isAdmin()) return;
  const item = allDocuments.find(x => x.id === docId); if (!item) return;
  docIdPendingMove = docId; document.getElementById('moveModalDocTitle').textContent = item.title;
  updateMoveFolderDropdown(item.category || "Tài liệu chung");
  const m = document.getElementById('moveFolderModal'); m.classList.remove('hidden'); m.classList.add('flex');
};
window.closeMoveModal = () => { const m = document.getElementById('moveFolderModal'); m.classList.add('hidden'); m.classList.remove('flex'); docIdPendingMove = null; };

async function executeMoveDocument(docId, targetFolder) {
  if (!isAdmin()) return;
  const item = allDocuments.find(x => x.id === docId); if (!item || !targetFolder) return;
  if ((item.category || "Tài liệu chung") === targetFolder) { window.closeMoveModal(); return; }
  try {
    for (const idItem of (item.allDocIds || [item.id])) await updateDoc(doc(db, "tai_lieu_trien_khai", idItem), { category: targetFolder });
    openFoldersState.add(targetFolder); window.closeMoveModal(); await loadDocuments();
  } catch (err) { alert("Lỗi khi di chuyển: " + err.message); }
}
document.getElementById('confirmMoveBtn').addEventListener('click', () => { if (isAdmin() && docIdPendingMove) executeMoveDocument(docIdPendingMove, document.getElementById('moveTargetSelect').value); });

// 7. Đăng bài đa tệp, dán text trực tiếp & sửa cho tất cả
function renderUploadQueueUI() {
  const sec = document.getElementById('selectedFilesSection');
  const listEl = document.getElementById('selectedFilesList');
  const countEl = document.getElementById('selectedFilesCount');
  const totalSizeBadge = document.getElementById('queueTotalSizeBadge');
  const footerSummary = document.getElementById('uploadSummaryFooter');

  if (uploadFilesQueue.length === 0) {
    sec.classList.add('hidden');
    footerSummary.textContent = "Chưa có tệp nào được đính kèm";
    return;
  }

  sec.classList.remove('hidden');
  countEl.textContent = `${uploadFilesQueue.length}`;
  let totalBytes = 0;
  uploadFilesQueue.forEach(f => { totalBytes += (f.size || 0); });
  totalSizeBadge.textContent = totalBytes > 1048576 ? `${(totalBytes / 1048576).toFixed(1)} MB` : `${Math.round(totalBytes / 1024)} KB`;

  let anyProcessing = uploadFilesQueue.some(f => f.status === 'processing');
  saveBtn.disabled = anyProcessing;
  saveBtn.textContent = anyProcessing ? "Đang xử lý tệp..." : (editingPostDocId ? "Lưu thay đổi bài đăng" : "Lưu bài đăng");

  listEl.innerHTML = uploadFilesQueue.map((item, idx) => {
    const isDone = item.status === 'done', isErr = item.status === 'error';
    let statusBadgeHtml = `<span class="text-[10px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded font-medium">${escapeHtml(item.statusMsg || 'Đang xử lý...')}</span>`;
    if (isDone) statusBadgeHtml = `<span class="text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded font-bold">✅ Đã trích xuất (${(item.extractedText || "").length.toLocaleString()} ký tự)</span>`;
    if (isErr) statusBadgeHtml = `<span class="text-[10px] text-red-700 bg-red-50 px-2 py-0.5 rounded font-bold">❌ ${escapeHtml(item.statusMsg || 'Lỗi')}</span>`;

    return `
      <div class="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 bg-white text-xs">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          ${getFileBadgeMini(item.type)}
          <span class="font-medium text-slate-800 truncate" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
          <span class="text-[11px] text-slate-400 shrink-0">(${(item.size / 1024).toFixed(0)} KB)</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          ${statusBadgeHtml}
          <button type="button" onclick="window.removeUploadFileFromQueue(${idx})" class="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded font-bold cursor-pointer transition" title="Xóa tệp này">&times;</button>
        </div>
      </div>`;
  }).join('');

  footerSummary.textContent = anyProcessing ? "Đang trích xuất dữ liệu các tệp đính kèm..." : `Đã sẵn sàng lưu ${uploadFilesQueue.length} tệp đính kèm`;
}

window.removeUploadFileFromQueue = (idx) => {
  if (!isAdmin()) return;
  uploadFilesQueue.splice(idx, 1);
  renderUploadQueueUI();
};

fileInput.addEventListener('change', async (e) => {
  if (!isAdmin()) return;
  const files = Array.from(e.target.files || []);
  if (files.length === 0) return;
  e.target.value = "";

  const mySession = activeUploadSessionId;

  for (const file of files) {
    const ext = file.name.split('.').pop().toLowerCase();
    const itemObj = {
      fileId: "f_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
      file, name: file.name, size: file.size, type: ext.toUpperCase(),
      base64Full: "", extractedText: "", status: "processing", statusMsg: "Đang đọc tệp..."
    };
    uploadFilesQueue.push(itemObj);
    renderUploadQueueUI();

    try {
      itemObj.base64Full = await readFileAsDataURL(file);
      if (mySession !== activeUploadSessionId) return;

      let textResult = "";
      const onProgress = (msg) => {
        if (mySession === activeUploadSessionId) {
          itemObj.statusMsg = msg;
          renderUploadQueueUI();
        }
      };

      if (ext === 'pdf') {
        const ab = await file.arrayBuffer();
        textResult = await extractPDFBufferWithSmartOCR(ab, onProgress, () => mySession !== activeUploadSessionId);
      } else if (ext === 'docx') {
        itemObj.statusMsg = "Đang đọc tài liệu Word...";
        renderUploadQueueUI();
        const ab = await file.arrayBuffer();
        textResult = cleanAndNormalizeVietnameseText((await mammoth.extractRawText({ arrayBuffer: ab })).value);
      } else if (['xlsx', 'xls', 'csv'].includes(ext)) {
        itemObj.statusMsg = "Đang đọc bảng tính Excel...";
        renderUploadQueueUI();
        const ab = await file.arrayBuffer();
        textResult = extractCleanTextFromExcelWorkbook(XLSX.read(ab, { type: 'array' }));
      } else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
        textResult = await extractImageFileWithSuperOCR(file, onProgress, () => mySession !== activeUploadSessionId);
      } else if (ext === 'txt') {
        textResult = cleanAndNormalizeVietnameseText(await file.text());
      }

      if (mySession !== activeUploadSessionId) return;
      itemObj.extractedText = (textResult || "").trim();
      itemObj.status = "done";
      itemObj.statusMsg = "Hoàn tất";
    } catch (err) {
      if (mySession !== activeUploadSessionId) return;
      itemObj.status = "error";
      itemObj.statusMsg = err.message || "Lỗi xử lý";
    }
    renderUploadQueueUI();
  }
});

window.pasteFromClipboardToNote = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) { alert("Clipboard đang trống!"); return; }
    const cleaned = cleanAndNormalizeVietnameseText(text);
    docContent.value = (docContent.value ? (docContent.value + "\n\n") : "") + cleaned;
    charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
  } catch (err) {
    alert("Trình duyệt chặn truy cập Clipboard tự động. Bạn vui lòng bấm chuột vào ô và nhấn phím Ctrl + V để dán!");
  }
};

window.triggerUploadTxtImport = () => { if (isAdmin()) { const inp = document.getElementById('uploadTxtFileInput'); inp.value = ""; inp.click(); } };

document.getElementById('uploadTxtFileInput').addEventListener('change', async (e) => {
  if (!isAdmin()) return;
  const txtFile = e.target.files[0]; if (!txtFile) return;
  try {
    const cleaned = cleanAndNormalizeVietnameseText(await txtFile.text()).trim();
    docContent.value = (docContent.value ? (docContent.value + "\n\n") : "") + cleaned;
    charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
  } catch (err) { alert("Lỗi khi đọc file .txt: " + err.message); }
  finally { e.target.value = ""; }
});

docContent.addEventListener('input', () => { charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`; });

function buildMergedQueueText() {
  let combined = "";
  const directNote = cleanAndNormalizeVietnameseText(docContent.value.trim());
  if (directNote) {
    combined += `[Ghi chú văn bản]\n${directNote}\n\n`;
  }
  uploadFilesQueue.forEach(f => {
    if (f.extractedText) {
      const lines = f.extractedText.split('\n');
      let tagged = "";
      lines.forEach(l => {
        const sub = l.match(/^\[(Trang \d+|Sheet:[^\]]+)\]/i);
        if (sub) tagged += `[Tệp: ${f.name} - ${sub[1]}]\n`;
        else tagged += l + "\n";
      });
      if (!/^\[Tệp:/i.test(tagged.trim())) tagged = `[Tệp: ${f.name}]\n` + tagged;
      combined += tagged.trim() + "\n\n";
    }
  });
  return combined.trim();
}

window.openEditAllExtractedTextModal = () => {
  if (!isAdmin()) return;
  const m = document.getElementById('editAllTextModal');
  const ta = document.getElementById('editAllTextarea');
  ta.value = buildMergedQueueText();
  m.classList.remove('hidden'); m.classList.add('flex');
};

window.closeEditAllTextModal = () => {
  const m = document.getElementById('editAllTextModal');
  m.classList.add('hidden'); m.classList.remove('flex');
};

window.saveEditAllTextModal = () => {
  const fullEdited = document.getElementById('editAllTextarea').value;
  const noteMatch = fullEdited.match(/\[Ghi chú văn bản\]([\s\S]*?)(?=\[Tệp:|$)/i);
  if (noteMatch) {
    docContent.value = noteMatch[1].trim();
    charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
  }

  uploadFilesQueue.forEach(f => {
    const fileRegex = new RegExp(`\\[Tệp:\\s*${escapeRegExp(f.name)}(?:\\s+-\\s+(?:Trang \\d+|Sheet:[^\\]]+))?\\]([\\s\\S]*?)(?=\\[Tệp:|\\[Ghi chú văn bản\\]|$)`, 'gi');
    const matches = [...fullEdited.matchAll(fileRegex)];
    if (matches.length > 0) {
      f.extractedText = matches.map(m => m[0].replace(new RegExp(`^\\[Tệp:\\s*${escapeRegExp(f.name)}\\s+-\\s+`, 'i'), '[').trim()).join("\n\n");
    }
  });

  renderUploadQueueUI();
  window.closeEditAllTextModal();
};

window.openEditPostModal = async (docId) => {
  if (!isAdmin() || !docId) return;
  const item = allDocuments.find(x => x.id === docId);
  if (!item) return;

  editingPostDocId = docId;
  uploadSessionCounter++;
  activeUploadSessionId = uploadSessionCounter;

  document.getElementById('uploadModalMainHeading').textContent = `✏️ Chỉnh sửa Bài đăng: "${item.title}"`;
  document.getElementById('uploadModalSubHeading').textContent = "Thêm/bớt tệp đính kèm, sửa hộp text trực tiếp và cập nhật bài đăng";
  document.getElementById('saveBtn').textContent = "Lưu thay đổi bài đăng";

  docTitle.value = item.title;
  updateUploadFolderDropdown(item.category || "Tài liệu chung");

  const notePage = (item.indexedPages || []).find(p => p.isNote);
  docContent.value = notePage ? notePage.rawText.trim() : "";
  charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;

  const revCb = document.getElementById('uploadMarkReviewedCheckbox');
  if (revCb) revCb.checked = Boolean(item.textReviewed);

  uploadFilesQueue = (item.filesList || []).map(f => {
    const pTexts = (item.indexedPages || []).filter(p => p.fileName === f.fileName).map(p => {
      const tag = p.sheetName ? `[Sheet: ${p.sheetName}]` : (p.fileType === 'PDF' ? `[Trang ${p.pageNum}]` : '');
      return `${tag}\n${p.rawText.trim()}`.trim();
    }).join("\n\n");

    return {
      fileId: f.fileId, name: f.fileName, size: f.fileSize || 0, type: f.fileType || "PDF",
      base64Full: "", isExisting: true, extractedText: pTexts, status: "done", statusMsg: "Tệp hiện có trên đám mây"
    };
  });

  renderUploadQueueUI();
  const m = document.getElementById('uploadModal');
  m.classList.remove('hidden'); m.classList.add('flex');
};

function resetUploadFormFields() {
  editingPostDocId = null;
  document.getElementById('uploadModalMainHeading').textContent = "Đăng tải Bài đăng & Đa tệp Tài liệu lên Đám mây";
  document.getElementById('uploadModalSubHeading').textContent = "Đính kèm đồng thời nhiều tài liệu: PDF, Word, Excel, Ảnh, Text trực tiếp...";
  document.getElementById('saveBtn').textContent = "Lưu bài đăng";
  docTitle.value = ""; docContent.value = ""; fileInput.value = "";
  uploadFilesQueue = [];
  const uTxt = document.getElementById('uploadTxtFileInput'); if (uTxt) uTxt.value = "";
  const revCb = document.getElementById('uploadMarkReviewedCheckbox'); if (revCb) revCb.checked = false;
  charCount.textContent = "0 ký tự";
  renderUploadQueueUI();
  saveBtn.disabled = false;
}

window.openUploadModal = async () => {
  if (!isAdmin()) return;
  uploadSessionCounter++; activeUploadSessionId = uploadSessionCounter; saveAbortRequested = true;
  resetUploadFormFields(); updateUploadFolderDropdown();
  const m = document.getElementById('uploadModal'); m.classList.remove('hidden'); m.classList.add('flex');
};

window.closeUploadModal = async () => {
  uploadSessionCounter++; activeUploadSessionId = uploadSessionCounter; saveAbortRequested = true;
  const m = document.getElementById('uploadModal'); m.classList.add('hidden'); m.classList.remove('flex');
  resetUploadFormFields();
};

function updateUploadFolderDropdown(selectedVal) {
  docCategorySelect.innerHTML = customFolders.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  if (selectedVal && customFolders.includes(selectedVal)) docCategorySelect.value = selectedVal;
  else if (currentSelectedFolder !== 'ALL' && customFolders.includes(currentSelectedFolder)) docCategorySelect.value = currentSelectedFolder;
}

saveBtn.addEventListener('click', async () => {
  if (!isAdmin()) return;
  let title = docTitle.value.trim();
  const directNote = cleanAndNormalizeVietnameseText(docContent.value.trim());
  const category = docCategorySelect.value || "Tài liệu chung";
  const isReviewed = Boolean(document.getElementById('uploadMarkReviewedCheckbox')?.checked);

  if (uploadFilesQueue.length === 0 && !directNote) {
    alert("Vui lòng đính kèm ít nhất một tệp tài liệu hoặc nhập nội dung văn bản trực tiếp trước khi lưu!");
    return;
  }

  if (!title) {
    title = uploadFilesQueue.length > 0 ? uploadFilesQueue[0].name.replace(/\.[^/.]+$/, "") : ("Bài đăng " + new Date().toLocaleDateString('vi-VN'));
  }

  const mySaveSessionId = activeUploadSessionId;
  saveAbortRequested = false; saveBtn.disabled = true;
  const createdChunkDocIds = [], createdMainDocIds = [];

  try {
    const isEditing = Boolean(editingPostDocId);
    const existingDoc = isEditing ? allDocuments.find(x => x.id === editingPostDocId) : null;
    const docGroupId = isEditing ? (existingDoc?.docGroupId || ("doc_" + Date.now())) : ("doc_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7));
    const nowStr = new Date().toLocaleString('vi-VN'), baseMs = isEditing ? (existingDoc?.createdAtMs || Date.now()) : Date.now();

    const savedFilesMetaList = [];
    for (let fIdx = 0; fIdx < uploadFilesQueue.length; fIdx++) {
      const fItem = uploadFilesQueue[fIdx];
      const fileChunkKey = `${docGroupId}_${fItem.fileId}`;
      let totalChunks = 0;

      if (fItem.base64Full) {
        const rawChunks = [];
        for (let i = 0; i < fItem.base64Full.length; i += MAX_BASE64_CHARS) rawChunks.push(fItem.base64Full.substring(i, i + MAX_BASE64_CHARS));
        totalChunks = rawChunks.length;

        for (let cIdx = 0; cIdx < rawChunks.length; cIdx++) {
          if (saveAbortRequested || mySaveSessionId !== activeUploadSessionId) throw new Error('UPLOAD_CANCELED');
          saveBtn.textContent = `Lưu tệp ${fIdx + 1}/${uploadFilesQueue.length} (${Math.round(((cIdx + 1) / totalChunks) * 100)}%)...`;
          const chunkRef = await addDoc(fileChunksColRef, {
            docGroupId, fileId: fItem.fileId, fileChunkKey, chunkIndex: cIdx, totalChunks,
            fileName: fItem.name, fileType: fItem.type, fileSize: fItem.size, data: rawChunks[cIdx]
          });
          createdChunkDocIds.push(chunkRef.id);
        }
        try { binaryCache.set(fileChunkKey, base64DataUrlToUint8Array(fItem.base64Full)); } catch (e) {}
      }

      savedFilesMetaList.push({
        fileId: fItem.fileId, fileName: fItem.name, fileType: fItem.type, fileSize: fItem.size,
        hasChunkedFile: Boolean(fItem.base64Full || fItem.isExisting), totalChunks
      });
    }

    let combinedFullContent = "";
    if (directNote) {
      combinedFullContent += `[Ghi chú văn bản]\n${directNote}\n\n`;
    }
    uploadFilesQueue.forEach(fItem => {
      if (fItem.extractedText) {
        const lines = fItem.extractedText.split('\n');
        let taggedText = "";
        lines.forEach(line => {
          const subMatch = line.match(/^\[(Trang \d+|Sheet:[^\]]+)\]/i);
          if (subMatch) taggedText += `[Tệp: ${fItem.name} - ${subMatch[1]}]\n`;
          else taggedText += line + "\n";
        });
        if (!/^\[Tệp:/i.test(taggedText.trim())) taggedText = `[Tệp: ${fItem.name}]\n` + taggedText;
        combinedFullContent += taggedText.trim() + "\n\n";
      }
    });

    const textChunks = [];
    for (let i = 0; i < combinedFullContent.length; i += MAX_TEXT_CHARS) textChunks.push(combinedFullContent.substring(i, i + MAX_TEXT_CHARS));
    if (textChunks.length === 0) textChunks.push("");

    if (isEditing && existingDoc) {
      for (const oldMainId of (existingDoc.allDocIds || [existingDoc.id])) {
        try { await deleteDoc(doc(db, "tai_lieu_trien_khai", oldMainId)); } catch (e) {}
      }
    }

    for (let tIdx = 0; tIdx < textChunks.length; tIdx++) {
      if (saveAbortRequested || mySaveSessionId !== activeUploadSessionId) throw new Error('UPLOAD_CANCELED');
      saveBtn.textContent = `Lưu bài đăng (${tIdx + 1}/${textChunks.length})...`;
      const mainRef = await addDoc(colRef, {
        docGroupId, partIndex: tIdx, totalParts: textChunks.length, title, category,
        fileType: savedFilesMetaList.length > 0 ? savedFilesMetaList[0].fileType : "TEXT",
        fileName: savedFilesMetaList.length > 0 ? savedFilesMetaList[0].fileName : "Văn bản",
        filesList: savedFilesMetaList, indexVersion: 2, textReviewed: isReviewed,
        textReviewedAt: isReviewed ? nowStr : (existingDoc?.textReviewedAt || null),
        content: textChunks[tIdx], createdAt: existingDoc?.createdAt || nowStr,
        createdAtMs: baseMs, timestamp: serverTimestamp(),
        annotations: existingDoc?.annotations || [],
        drawings: existingDoc?.drawings || []
      });
      createdMainDocIds.push(mainRef.id);
    }

    openFoldersState.add(category);
    if (mySaveSessionId === activeUploadSessionId) await window.closeUploadModal();
    await loadDocuments();
  } catch (err) {
    if (err && err.message === 'UPLOAD_CANCELED') return;
    if (mySaveSessionId === activeUploadSessionId) alert("Lỗi khi lưu bài đăng: " + err.message);
  } finally {
    if (mySaveSessionId === activeUploadSessionId) { saveBtn.disabled = false; saveBtn.textContent = "Lưu bài đăng"; }
  }
});

// 8. Tra cứu và hiển thị thẻ kết quả
window.clearSearchBox = (boxNum) => { if (boxNum === 1 || boxNum === 0) searchInput1.value = ""; if (boxNum === 2 || boxNum === 0) searchInput2.value = ""; performSearch(); };

function formatProximityBadgeLabel(bestMatch, totalTerms) {
  if (!bestMatch || !bestMatch.cluster) return `🎯 Vị trí 1`;
  const c = bestMatch.cluster;
  const exactTag = c.hasExact ? "★ Chính xác" : "✨ Linh động";
  const srcName = bestMatch.pageObj?.displayLabel || `Trang ${bestMatch.pageNum}`;
  if (totalTerms <= 1) return `${exactTag} • ${srcName}`;
  if (bestMatch.isCrossPage) return `🎯 Nối đoạn (cách ${c.gapWords} từ) • ${srcName}`;
  if (c.gapWords === 0 && c.lineBreaks === 0) return `${exactTag} • Liền câu • ${srcName}`;
  if (c.lineBreaks === 0) return `${exactTag} • Cùng dòng (cách ${c.gapWords} từ) • ${srcName}`;
  if (c.sentenceBreaks === 0) return `🎯 Cùng đoạn (cách ${c.gapWords} từ) • ${srcName}`;
  return bestMatch.isCloseMatch ? `🎯 Cách ${c.gapWords} từ • ${srcName}` : `📍 Cách xa (${c.gapWords} từ) • ${srcName}`;
}

function buildProximitySnippetHtml(bestMatch, kw1, kw2) {
  const text = bestMatch?.snippetSourceText || "", c = bestMatch?.cluster;
  if (!text || !c) return "";
  let rawSnippet = "";
  if (c.endChar - c.startChar <= 220) {
    let s = Math.max(0, c.startChar - 70), e = Math.min(text.length, c.endChar + 75);
    if (s > 0) { const sp = text.indexOf(' ', s); if (sp !== -1 && sp < c.startChar) s = sp + 1; }
    if (e < text.length) { const sp = text.lastIndexOf(' ', e); if (sp > c.endChar) e = sp; }
    rawSnippet = (s > 0 ? "... " : "") + text.slice(s, e).replace(/\s+/g, ' ').trim() + (e < text.length ? " ..." : "");
  } else {
    const fh = c.repHits[0], lh = c.repHits[c.repHits.length - 1];
    let s1 = Math.max(0, fh.pos - 45), e1 = Math.min(text.length, fh.end + 55), s2 = Math.max(0, lh.pos - 55), e2 = Math.min(text.length, lh.end + 45);
    if (s1 > 0) { const sp = text.indexOf(' ', s1); if (sp !== -1 && sp < fh.pos) s1 = sp + 1; }
    if (e1 < text.length) { const sp = text.lastIndexOf(' ', e1); if (sp > fh.end) e1 = sp; }
    if (s2 > 0) { const sp = text.indexOf(' ', s2); if (sp !== -1 && sp < lh.pos) s2 = sp + 1; }
    if (e2 < text.length) { const sp = text.lastIndexOf(' ', e2); if (sp > lh.end) e2 = sp; }
    rawSnippet = `${(s1 > 0 ? "... " : "") + text.slice(s1, e1).replace(/\s+/g, ' ').trim()} ... ${text.slice(s2, e2).replace(/\s+/g, ' ').trim() + (e2 < text.length ? " ..." : "")}`;
  }
  return highlightBothKeywordsInPlainText(rawSnippet, kw1, kw2, true);
}

function performSearch() {
  if (!auth.currentUser) return;
  try {
    const kw1 = searchInput1.value.trim(), kw2 = searchInput2.value.trim();
    clearBtn1.classList.toggle('hidden', !kw1); clearBtn2.classList.toggle('hidden', !kw2); clearAllSearchBtn.classList.toggle('hidden', !kw1 && !kw2);
    
    // Lưu lịch sử tìm kiếm tự động
    if (kw1) saveSearchTermToHistory(1, kw1);
    if (kw2) saveSearchTermToHistory(2, kw2);

    const q1 = parseSearchBoxQuery(kw1), q2 = parseSearchBoxQuery(kw2);
    currentSearchMatchedDocsMap.clear();

    const combinedTerms = [], seenTermKeys = new Set();
    q1.terms.forEach(t => { if (!seenTermKeys.has(t.key)) { seenTermKeys.add(t.key); combinedTerms.push({ ...t, boxNum: 1 }); } });
    q2.terms.forEach(t => { if (!seenTermKeys.has(t.key)) { seenTermKeys.add(t.key); combinedTerms.push({ ...t, boxNum: 2 }); } });
    const K = combinedTerms.length;
    if (K === 0) { resultCount.textContent = "Nhập từ khóa để tra cứu"; resultsList.innerHTML = ""; renderFolderTree(); return; }

    const folderDocs = allDocuments.filter(d => currentSelectedFolder === "ALL" || (d.category || "Tài liệu chung") === currentSelectedFolder);
    const termDocFreqs = new Array(K).fill(0), docPageTermCache = new Map();
    folderDocs.forEach(d => {
      const pCache = (d.indexedPages || []).map(p => combinedTerms.map((tObj, tIdx) => { const res = findTermOccurrencesInPage(p, tObj); if (res.hits.length > 0 && !res.isFuzzy) termDocFreqs[tIdx]++; return res; }));
      docPageTermCache.set(d.id, pCache);
    });

    const termIdfs = termDocFreqs.map(df => Math.max(0.1, Math.log(1 + (totalPagesGlobal - df + 0.5) / (df + 0.5))));
    const exactCloseItems = [], exactDistantItems = [], fuzzyOcrMatchedItems = [];

    folderDocs.forEach(d => {
      const pages = d.indexedPages || [], pCache = docPageTermCache.get(d.id) || [], exactMatches = [], fuzzyMatches = [];
      for (let i = 0; i < pages.length; i++) {
        const pObj = pages[i], perTerm = pCache[i];
        let allPresent = true, anyFuzzy = false, bm25Secondary = 0; const hitGroups = [], docLen = pObj.length || 1;
        for (let t = 0; t < K; t++) {
          const r = perTerm[t]; if (r.hits.length === 0) { allPresent = false; break; }
          if (r.isFuzzy) anyFuzzy = true; hitGroups.push(r.hits);
          const tf = r.hits.length;
          bm25Secondary += termIdfs[t] * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (docLen / avgPageLengthGlobal))));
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
        const exactPageSet = new Set(exactMatches.map(m => m.pageNum));
        for (let i = 0; i < pages.length - 1; i++) {
          const pA = pages[i], pB = pages[i + 1];
          if (exactPageSet.has(pA.pageNum) || exactPageSet.has(pB.pageNum)) continue;
          const perA = pCache[i], perB = pCache[i + 1]; let unionExactOk = true;
          for (let t = 0; t < K; t++) if (!(perA[t].hits.length > 0 && !perA[t].isFuzzy) && !(perB[t].hits.length > 0 && !perB[t].isFuzzy)) { unionExactOk = false; break; }
          if (!unionExactOk) continue;

          const tailA = pA.rawText.slice(-2200), headB = pB.rawText.slice(0, 2200), bridgeText = `${tailA}\n${headB}`;
          const bridgeObj = { rawText: bridgeText, nfcLowerText: toVietnameseLowerNFC(bridgeText), asciiLowerText: removeAccents(bridgeText) };
          const bridgeGroups = []; let bridgeOk = true;
          for (let t = 0; t < K; t++) { const bh = findPhraseOccurrencesInPage(bridgeObj, combinedTerms[t].matcher); if (bh.length === 0) { bridgeOk = false; break; } bridgeGroups.push(bh); }
          if (!bridgeOk) continue;
          const bridgeCluster = findBestProximityCluster(bridgeText, bridgeGroups);
          if (bridgeCluster && bridgeCluster.startChar < tailA.length && bridgeCluster.endChar > tailA.length) {
            const scored = computeProximityPageScore({ cluster: bridgeCluster, totalTerms: K, box1Exact: false, box2Exact: false, bm25Secondary: 1.0, isCrossPage: true });
            exactMatches.push({ pageObj: pA, pageNum: pA.pageNum, score: scored.score, isCloseMatch: scored.isCloseMatch, cluster: bridgeCluster, isCrossPage: true, crossNextPage: pB.pageNum, snippetSourceText: bridgeText });
          }
        }
      }

      let titleMatchScore = 0;
      combinedTerms.forEach(tObj => { if (new RegExp(tObj.matcher.regex.source, 'iu').test(tObj.matcher.isAccented ? d.nfcTitle : d.asciiTitle)) titleMatchScore += 6.0; });

      if (exactMatches.length > 0) {
        exactMatches.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
        const bestMatch = exactMatches[0];
        const matchingFile = (d.filesList || []).find(f => f.fileName === bestMatch.pageObj.fileName) || (d.filesList ? d.filesList[0] : null);
        currentSearchMatchedDocsMap.set(d.id, {
          firstPageNum: bestMatch.pageNum, firstFileId: matchingFile ? matchingFile.fileId : null,
          pageCount: exactMatches.length, isFuzzy: false,
          rankedPages: exactMatches.map(m => ({ pageNum: m.pageNum, pageObj: m.pageObj, isCloseMatch: m.isCloseMatch, gapWords: m.cluster.gapWords }))
        });
        const entry = { doc: d, docScore: bestMatch.score + titleMatchScore, isFuzzyCard: false, bestMatch, matchedPages: exactMatches, totalTerms: K };
        if (bestMatch.isCloseMatch) exactCloseItems.push(entry); else exactDistantItems.push(entry);
      } else if (fuzzyMatches.length > 0) {
        fuzzyMatches.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
        const bestMatch = fuzzyMatches[0];
        const matchingFile = (d.filesList || []).find(f => f.fileName === bestMatch.pageObj.fileName) || (d.filesList ? d.filesList[0] : null);
        currentSearchMatchedDocsMap.set(d.id, {
          firstPageNum: bestMatch.pageNum, firstFileId: matchingFile ? matchingFile.fileId : null,
          pageCount: fuzzyMatches.length, isFuzzy: true,
          rankedPages: fuzzyMatches.map(m => ({ pageNum: m.pageNum, pageObj: m.pageObj, isCloseMatch: m.isCloseMatch, gapWords: m.cluster.gapWords }))
        });
        fuzzyOcrMatchedItems.push({ doc: d, docScore: bestMatch.score + titleMatchScore, isFuzzyCard: true, bestMatch, matchedPages: fuzzyMatches, totalTerms: K });
      }
    });

    exactCloseItems.sort((a, b) => b.docScore - a.docScore); exactDistantItems.sort((a, b) => b.docScore - a.docScore); fuzzyOcrMatchedItems.sort((a, b) => b.docScore - a.docScore);
    const totalExact = exactCloseItems.length + exactDistantItems.length;
    resultCount.innerHTML = `Tìm thấy <strong class="text-sky-800">${totalExact}</strong> bài đăng khớp` +
      (exactCloseItems.length > 0 && exactDistantItems.length > 0 ? ` (${exactCloseItems.length} kết hợp gần • ${exactDistantItems.length} nằm xa)` : ``) +
      (fuzzyOcrMatchedItems.length > 0 ? ` • <strong class="text-purple-700">${fuzzyOcrMatchedItems.length}</strong> OCR mờ` : ``);

    renderFolderTree(); renderResults(exactCloseItems, exactDistantItems, fuzzyOcrMatchedItems);
  } catch (err) { console.error("Search Error:", err); }
}

const debouncedSearch = debounce(performSearch, 140);
searchInput1.addEventListener('input', debouncedSearch);
searchInput2.addEventListener('input', debouncedSearch);

function renderCompactDocRowHtml(itemObj, rankIdx) {
  const { doc: d, isFuzzyCard, bestMatch, matchedPages, totalTerms } = itemObj;
  const bestPageNum = bestMatch ? bestMatch.pageNum : 1;
  const pageCount = matchedPages.length, folderName = d.category || 'Tài liệu chung';
  const isClose = bestMatch ? bestMatch.isCloseMatch : true;
  const snippetHtml = buildProximitySnippetHtml(bestMatch, searchInput1.value.trim(), searchInput2.value.trim()), proximityLabel = formatProximityBadgeLabel(bestMatch, totalTerms);
  const rowStyle = isFuzzyCard ? 'bg-purple-50/40 hover:bg-purple-100/60 border-purple-200 hover:border-purple-400' : (isClose ? 'bg-amber-50/40 hover:bg-sky-50/80 border-amber-300/90 hover:border-sky-400' : 'bg-white hover:bg-slate-50 border-slate-200 hover:border-slate-400');
  const badgeStyle = isFuzzyCard ? 'text-purple-800 bg-purple-100 border-purple-200' : (isClose ? 'text-amber-950 bg-amber-100 border-amber-300' : 'text-slate-600 bg-slate-100 border-slate-300');

  const targetFileObj = (d.filesList || []).find(f => f.fileName === bestMatch?.pageObj?.fileName) || (d.filesList ? d.filesList[0] : null);
  const targetFileId = targetFileObj ? targetFileObj.fileId : '';

  // Hộp text trực tiếp song song (giữ nguyên từng dòng xuống hàng)
  const directNotePage = (d.indexedPages || []).find(p => p.isNote);
  let noteBoxHtml = "";
  if (directNotePage && directNotePage.rawText.trim()) {
    const highlightedNote = highlightBothKeywordsInPlainText(directNotePage.rawText.trim(), searchInput1.value.trim(), searchInput2.value.trim(), true);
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
            <button type="button" onclick="event.stopPropagation(); window.openOriginalAtPage('${d.id}', 1, '${f.fileId}')" class="h-6 px-2 rounded-md border text-[11px] flex items-center gap-1 transition cursor-pointer ${fCls}" title="Mở tệp ${escapeHtml(f.fileName)}">
              ${getFileBadgeMini(f.fileType)}
              <span class="truncate max-w-[120px] sm:max-w-[180px]">${escapeHtml(f.fileName)}</span>
              ${isMatchedFile ? `<span class="text-[9px] bg-amber-400 text-slate-950 px-1 rounded font-bold">Khớp</span>` : ''}
            </button>`;
        }).join('')}
      </div>`;
  }

  return `
    <div onclick="window.openOriginalAtPage('${d.id}', ${bestPageNum}, '${targetFileId}')" class="group cursor-pointer rounded-xl border ${rowStyle} px-3.5 sm:px-4 py-3 shadow-sm transition space-y-2.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex items-start sm:items-center gap-2 min-w-0 flex-1">
          <span class="text-[11px] sm:text-xs font-extrabold ${isFuzzyCard ? 'bg-purple-200 text-purple-900' : (isClose ? 'bg-amber-200 text-amber-950' : 'bg-slate-200 text-slate-700')} px-1.5 sm:px-2 py-0.5 rounded shrink-0 mt-0.5 sm:mt-0">#${rankIdx + 1}</span>
          <div class="mt-0.5 sm:mt-0 shrink-0">${renderPostFilesBadgePills(d.filesList)}</div>
          <div class="text-xs sm:text-[15px] flex flex-wrap sm:flex-nowrap items-center gap-1 sm:gap-1.5 min-w-0">
            <span class="font-semibold text-sky-800 bg-sky-100/70 px-2 py-0.5 rounded text-[11px] sm:text-xs shrink-0">${escapeHtml(folderName)}</span>
            <span class="text-slate-400 font-bold">/</span>
            <span class="font-bold text-slate-900 group-hover:text-sky-700 sm:truncate break-words transition">${escapeHtml(d.title)}</span>
          </div>
        </div>
        <div class="flex items-center justify-end gap-1.5 shrink-0 self-end sm:self-auto flex-wrap">
          <span class="text-[11px] font-bold ${badgeStyle} border px-2.5 py-0.5 rounded-full">${proximityLabel}</span>
          <span class="text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-full">${pageCount} vị trí</span>
          ${isAdmin() ? `<button type="button" onclick="event.stopPropagation(); window.openEditPostModal('${d.id}')" class="h-6 px-2 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[11px] font-bold transition cursor-pointer">✏️ Sửa bài</button>` : ''}
          ${(d.filesList && d.filesList.length > 0) ? `<button type="button" id="btn-download-${d.id}" onclick="event.stopPropagation(); window.downloadOrOpenFile('${d.id}', 'download')" class="h-6 px-2 rounded bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold transition cursor-pointer" title="Tải tệp đính kèm">📥</button>` : ''}
        </div>
      </div>
      ${attachedFilesListHtml}
      ${noteBoxHtml}
      ${snippetHtml ? `<div class="text-xs text-slate-700 bg-white/85 border border-slate-200/80 rounded-lg px-3 py-2 leading-relaxed line-clamp-2">${snippetHtml}</div>` : ''}
    </div>`;
}

function renderResults(closeItems, distantItems, fuzzyItems) {
  if (closeItems.length === 0 && distantItems.length === 0 && fuzzyItems.length === 0) {
    resultsList.innerHTML = `<div class="bg-white p-6 sm:p-8 rounded-xl text-center border border-slate-200"><p class="text-xs sm:text-sm font-semibold text-slate-600">Không tìm thấy bài đăng nào chứa nội dung phù hợp.</p></div>`;
    return;
  }
  let html = "";
  if (closeItems.length > 0) html += `<div class="space-y-2.5"><div class="text-[11px] sm:text-xs font-bold text-slate-600 uppercase tracking-wider px-1">Kết quả ưu tiên theo độ kết hợp gần nhau:</div>${closeItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  if (distantItems.length > 0) html += `<div class="pt-3 space-y-2.5"><div class="text-[11px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider px-1">Kết quả có đủ cụm từ khóa nhưng nằm xa nhau:</div>${distantItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  if (fuzzyItems.length > 0) html += `<div class="pt-3 space-y-2.5"><div class="text-[11px] sm:text-xs font-bold text-purple-800 uppercase tracking-wider px-1">Gợi ý khớp gần đúng trên bản Scan / OCR mờ:</div>${fuzzyItems.map((it, i) => renderCompactDocRowHtml(it, i)).join('')}</div>`;
  resultsList.innerHTML = html;
}

// 9. Trình xem tài liệu gốc & Tải file an toàn
function revokeActiveViewerBlobUrls() { while (activeViewerBlobUrls.length > 0) { try { URL.revokeObjectURL(activeViewerBlobUrls.pop()); } catch (e) {} } }

async function fetchAttachedFileBinary(docItem, fileId, onProgress) {
  const gId = docItem.docGroupId || docItem.id;
  const cacheKey = `${gId}_${fileId || 'main'}`;
  if (binaryCache.has(cacheKey)) return binaryCache.get(cacheKey);
  if (binaryCache.has(gId)) return binaryCache.get(gId);

  const targetFile = (docItem.filesList || []).find(f => f.fileId === fileId);
  if (targetFile && targetFile.fileData) {
    const decoded = base64DataUrlToUint8Array(targetFile.fileData);
    binaryCache.set(cacheKey, decoded); return decoded;
  }

  if (docItem.fileData) {
    const decoded = base64DataUrlToUint8Array(docItem.fileData);
    binaryCache.set(cacheKey, decoded); return decoded;
  }

  if (onProgress) onProgress(`Đang tải tệp "${targetFile ? targetFile.fileName : 'đính kèm'}"...`);

  let snap = null;
  if (gId && fileId && fileId !== 'file_legacy') {
    try {
      const fileChunkKey = `${gId}_${fileId}`;
      snap = await getDocs(query(fileChunksColRef, where("fileChunkKey", "==", fileChunkKey)));
    } catch (e) {}
  }

  if (!snap || snap.empty) {
    const queryGroupId = docItem.docGroupId || docItem.id;
    if (queryGroupId) {
      try {
        snap = await getDocs(query(fileChunksColRef, where("docGroupId", "==", queryGroupId)));
      } catch (e) {}
    }
  }

  if (!snap || snap.empty) return null;

  const fullBase64 = snap.docs.map(d => d.data()).sort((a, b) => a.chunkIndex - b.chunkIndex).map(c => c.data).join("");
  const decoded = base64DataUrlToUint8Array(fullBase64);
  binaryCache.set(cacheKey, decoded);
  return decoded;
}

window.downloadOrOpenFile = async (docId, mode = 'download', specificFileId = null) => {
  const item = allDocuments.find(x => x.id === docId); if (!item) return;
  const fList = item.filesList || [];
  const fileIdToGet = specificFileId || (activeViewerFileItem ? activeViewerFileItem.fileId : (fList[0] ? fList[0].fileId : 'file_legacy'));
  const targetFileObj = fList.find(f => f.fileId === fileIdToGet);
  const fileNameToSave = targetFileObj ? targetFileObj.fileName : (item.fileName || `${item.title}.pdf`);

  const btnEl = document.getElementById(`btn-download-${docId}`);
  if (btnEl) { btnEl.innerHTML = "⏳"; btnEl.disabled = true; }

  try {
    const decoded = await fetchAttachedFileBinary(item, fileIdToGet);
    if (!decoded) { alert("Không tìm thấy dữ liệu gốc của tệp này."); return; }
    const blobUrl = URL.createObjectURL(new Blob([decoded.bytes], { type: decoded.mime }));
    if (mode === 'open') {
      window.open(blobUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } else {
      const a = document.createElement('a'); a.href = blobUrl; a.download = fileNameToSave;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    }
  } catch (err) { alert("Lỗi khi tải tệp: " + err.message); }
  finally { if (btnEl) { btnEl.innerHTML = "📥"; btnEl.disabled = false; } }
};

window.openOriginalAtPage = async (docId, targetPageNum = 1, targetFileId = null) => {
  const item = allDocuments.find(x => x.id === docId || x.docGroupId === docId); if (!item) return;
  selectedDocIdInTree = item.id;
  renderFolderTree();
  activeViewerDoc = item;
  pdfState.activeViewerDoc = item;
  pdfState.activeKw1 = searchInput1.value.trim();
  pdfState.activeKw2 = searchInput2.value.trim();
  isRawTextMode = false;
  pendingAutoMarkReviewedOnSave = false;

  try {
    safeSetLocal('viewer_last_state', JSON.stringify({ docId: item.id, targetPageNum, targetFileId }));
    window.location.hash = `#doc=${item.id}&page=${targetPageNum || 1}&file=${targetFileId || ''}`;
  } catch (e) {}

  const modal = document.getElementById('originalViewerModal');
  modal.classList.remove('hidden'); modal.classList.add('flex');

  document.getElementById('viewerTitle').textContent = item.title;
  document.getElementById('viewerTitle').title = item.title;

  updateViewerNotesCountBadge();
  renderViewerAttachedFilesTabs(item, targetFileId);

  const files = item.filesList || [];
  let selectedFile = null;
  if (targetFileId) selectedFile = files.find(f => f.fileId === targetFileId);
  if (!selectedFile && files.length > 0) selectedFile = files[0];

  pdfState.activeViewerFileItem = selectedFile;
  await loadAndDisplayViewerFile(selectedFile, targetPageNum);
};

function renderViewerAttachedFilesTabs(docItem, activeFileId) {
  const bar = document.getElementById('attachedFilesBar');
  const tabsList = document.getElementById('attachedFilesTabsList');
  const files = docItem.filesList || [];

  if (files.length <= 1) {
    bar.classList.add('hidden'); return;
  }

  bar.classList.remove('hidden');
  tabsList.innerHTML = files.map((f, idx) => {
    const isActive = activeFileId ? (f.fileId === activeFileId) : (idx === 0);
    const cls = isActive ? 'bg-sky-600 text-white font-extrabold shadow-sm' : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white border border-slate-700';
    return `
      <button type="button" onclick="window.switchViewerAttachedFile('${f.fileId}')" class="px-2.5 py-1 rounded-md text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 cursor-pointer ${cls}">
        ${getFileBadgeMini(f.fileType)}
        <span class="truncate max-w-[140px] sm:max-w-[200px]" title="${escapeHtml(f.fileName)}">${escapeHtml(f.fileName)}</span>
      </button>`;
  }).join('');
}

window.switchViewerAttachedFile = async (fileId) => {
  if (!activeViewerDoc) return;
  const files = activeViewerDoc.filesList || [];
  const fileObj = files.find(f => f.fileId === fileId);
  if (!fileObj) return;
  pdfState.activeViewerFileItem = fileObj;
  renderViewerAttachedFilesTabs(activeViewerDoc, fileId);
  await loadAndDisplayViewerFile(fileObj, 1);
};

// 10. Quản lý Highlight người đọc tự chọn & Sổ tay Note
function updateViewerNotesCountBadge() {
  const badge = document.getElementById('viewerNotesCountBadge');
  if (!badge) return;
  const count = (activeViewerDoc?.annotations || []).length;
  badge.textContent = `${count}`;
}

async function saveDocAnnotationsToCloud(docItem) {
  if (!docItem) return;
  const annots = docItem.annotations || [];
  for (const docId of (docItem.allDocIds || [docItem.id])) {
    try {
      await updateDoc(doc(db, "tai_lieu_trien_khai", docId), { annotations: annots });
    } catch (e) {
      console.error("Lỗi lưu ghi chú:", e);
    }
  }
  updateViewerNotesCountBadge();
}

// Bắt sự kiện quét chọn chữ (bôi đen) trên tài liệu
function setupTextSelectionListener() {
  const container = document.getElementById('viewerScrollContainer');
  if (!container) return;

  const handleSelection = () => {
    if (pdfState.isDrawingMode) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;

    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 2) return;

    const range = sel.getRangeAt(0);
    let pageNum = pdfState.activePdfPage || 1;
    let node = range.commonAncestorContainer;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;

    const slot = node.closest('.pdf-page-slot');
    if (slot && slot.dataset.pageNum) {
      pageNum = parseInt(slot.dataset.pageNum, 10);
    } else {
      const rawDiv = node.closest('[id^="raw-page-"]');
      if (rawDiv) {
        const m = rawDiv.id.match(/raw-page-(\d+)/);
        if (m) pageNum = parseInt(m[1], 10);
      }
    }

    const rect = range.getBoundingClientRect();
    if (!rect || rect.width === 0) return;

    selectedAnnotationState = {
      text: selectedText,
      pageNum,
      fileId: activeViewerFileItem?.fileId || null,
      fileName: activeViewerFileItem?.fileName || null
    };

    const tb = document.getElementById('selectionToolbar');
    if (tb) {
      tb.style.top = `${Math.max(12, rect.top - 46)}px`;
      tb.style.left = `${Math.max(10, Math.min(window.innerWidth - 250, rect.left + rect.width / 2 - 120))}px`;
      tb.classList.remove('hidden');
    }
  };

  container.addEventListener('mouseup', handleSelection);
  container.addEventListener('touchend', () => setTimeout(handleSelection, 200));

  document.addEventListener('mousedown', (e) => {
    const tb = document.getElementById('selectionToolbar');
    if (tb && !tb.classList.contains('hidden') && !tb.contains(e.target)) {
      const addModal = document.getElementById('addNoteQuickModal');
      if (addModal && !addModal.classList.contains('hidden')) return;
      window.closeSelectionToolbar();
    }
  });
}

window.closeSelectionToolbar = () => {
  const tb = document.getElementById('selectionToolbar');
  if (tb) tb.classList.add('hidden');
};

// Áp dụng tô màu highlight tự chọn (Vàng, Xanh, Tím)
window.applySelectedHighlight = async (color = 'yellow') => {
  if (!selectedAnnotationState || !activeViewerDoc) return;
  const newAnnot = {
    id: "ann_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    text: selectedAnnotationState.text,
    color,
    note: "",
    pageNum: selectedAnnotationState.pageNum,
    fileId: selectedAnnotationState.fileId,
    fileName: selectedAnnotationState.fileName,
    createdAt: new Date().toLocaleString('vi-VN'),
    createdBy: auth.currentUser?.email?.replace(/@tailieu\.local$/, '') || "User"
  };

  if (!Array.isArray(activeViewerDoc.annotations)) activeViewerDoc.annotations = [];
  activeViewerDoc.annotations.push(newAnnot);

  await saveDocAnnotationsToCloud(activeViewerDoc);

  if (pdfState.activePdfInstance && !isRawTextMode) {
    const slot = document.getElementById(`pdf-page-slot-${selectedAnnotationState.pageNum}`);
    if (slot) slot.dataset.rendered = "false";
    await renderSinglePdfPageSlot(selectedAnnotationState.pageNum, false);
  } else {
    populateRawTextViewWithPageAnchors(activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  }

  window.closeSelectionToolbar();
  window.getSelection()?.removeAllRanges();
};

window.openAddNoteModalFromSelection = () => {
  if (!selectedAnnotationState) return;
  const modal = document.getElementById('addNoteQuickModal');
  document.getElementById('addNoteSelectedTextPreview').textContent = selectedAnnotationState.text;
  document.getElementById('addNoteInputContent').value = "";
  modal.classList.remove('hidden'); modal.classList.add('flex');
  window.closeSelectionToolbar();
  setTimeout(() => document.getElementById('addNoteInputContent').focus(), 100);
};

window.closeAddNoteModal = () => {
  const modal = document.getElementById('addNoteQuickModal');
  modal.classList.add('hidden'); modal.classList.remove('flex');
};

window.saveAnnotationNoteSubmit = async () => {
  if (!selectedAnnotationState || !activeViewerDoc) return;
  const noteContent = cleanAndNormalizeVietnameseText(document.getElementById('addNoteInputContent').value.trim());
  const checkedColor = document.querySelector('input[name="noteColorPick"]:checked')?.value || 'yellow';

  const newAnnot = {
    id: "ann_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    text: selectedAnnotationState.text,
    color: checkedColor,
    note: noteContent,
    pageNum: selectedAnnotationState.pageNum,
    fileId: selectedAnnotationState.fileId,
    fileName: selectedAnnotationState.fileName,
    createdAt: new Date().toLocaleString('vi-VN'),
    createdBy: auth.currentUser?.email?.replace(/@tailieu\.local$/, '') || "User"
  };

  if (!Array.isArray(activeViewerDoc.annotations)) activeViewerDoc.annotations = [];
  activeViewerDoc.annotations.push(newAnnot);

  await saveDocAnnotationsToCloud(activeViewerDoc);

  if (pdfState.activePdfInstance && !isRawTextMode) {
    const slot = document.getElementById(`pdf-page-slot-${selectedAnnotationState.pageNum}`);
    if (slot) slot.dataset.rendered = "false";
    await renderSinglePdfPageSlot(selectedAnnotationState.pageNum, false);
  } else {
    populateRawTextViewWithPageAnchors(activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  }

  window.closeAddNoteModal();
  window.getSelection()?.removeAllRanges();
};

// Sổ tay ghi chú
window.toggleNotesNotebookModal = (show = true) => {
  const modal = document.getElementById('notesNotebookModal');
  if (!modal) return;
  if (!show) {
    modal.classList.add('hidden'); modal.classList.remove('flex');
    return;
  }

  const container = document.getElementById('notesNotebookListContainer');
  const annots = activeViewerDoc?.annotations || [];

  if (annots.length === 0) {
    container.innerHTML = `<div class="text-xs text-slate-500 italic text-center py-10 bg-white rounded-xl border border-slate-200">Chưa có đoạn highlight hoặc ghi chú nào. Hãy quét chọn văn bản trên tài liệu để tạo ghi chú mới!</div>`;
  } else {
    container.innerHTML = annots.map((ann) => {
      const colorIcon = ann.color === 'green' ? '🟢' : (ann.color === 'purple' ? '🟣' : '🟡');
      const pageLabel = ann.pageNum ? `Trang ${ann.pageNum}` : 'Văn bản';
      const fileLabel = ann.fileName ? ` • ${escapeHtml(ann.fileName)}` : '';
      return `
        <div class="bg-white border border-slate-200 rounded-xl p-3 shadow-sm hover:border-sky-400 transition cursor-pointer space-y-1.5" onclick="window.jumpToAnnotationLocation(${ann.pageNum || 1}, '${ann.fileId || ''}')">
          <div class="flex items-center justify-between text-xs">
            <span class="font-bold text-slate-800 flex items-center gap-1">
              <span>${colorIcon}</span> <span class="text-sky-700 bg-sky-50 px-2 py-0.5 rounded">${pageLabel}${fileLabel}</span>
            </span>
            <div class="flex items-center gap-2">
              <span class="text-[10px] text-slate-400">${escapeHtml(ann.createdAt || '')}</span>
              <button type="button" onclick="event.stopPropagation(); window.deleteUserAnnotation('${ann.id}')" class="text-slate-400 hover:text-red-600 px-1 font-bold text-xs" title="Xóa ghi chú này">✕</button>
            </div>
          </div>
          <p class="text-xs text-slate-600 italic bg-slate-50 p-2 rounded-lg border border-slate-100 line-clamp-2">"${escapeHtml(ann.text)}"</p>
          ${ann.note ? `<div class="text-xs text-slate-900 font-medium whitespace-pre-wrap pl-1 border-l-2 border-sky-500">📝 ${escapeHtml(ann.note)}</div>` : ''}
        </div>`;
    }).join('');
  }

  modal.classList.remove('hidden'); modal.classList.add('flex');
};

window.jumpToAnnotationLocation = async (pageNum, fileId) => {
  window.toggleNotesNotebookModal(false);
  if (fileId && activeViewerFileItem?.fileId !== fileId) {
    await window.switchViewerAttachedFile(fileId);
  }
  await window.goToPdfPage(pageNum);
};

window.deleteUserAnnotation = async (annId) => {
  if (!activeViewerDoc || !confirm("Bạn có chắc muốn xóa highlight/ghi chú này không?")) return;
  activeViewerDoc.annotations = (activeViewerDoc.annotations || []).filter(a => a.id !== annId);
  await saveDocAnnotationsToCloud(activeViewerDoc);

  if (pdfState.activePdfInstance && !isRawTextMode) {
    cleanupContinuousPdfObserver();
    await buildContinuousPdfPagesLayout(pdfState.activePdfPage, false);
  } else {
    populateRawTextViewWithPageAnchors(activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  }

  window.toggleNotesNotebookModal(true);
};

// 11. ĐỒNG BỘ NÉT VẼ LÊN FIREBASE ĐÁM MÂY
window.saveCurrentDrawingsToCloud = async () => {
  if (!activeViewerDoc) return;
  const btn = document.getElementById('btnSaveDrawingsCloud');
  const origText = btn ? btn.innerHTML : "";
  if (btn) { btn.innerHTML = "⏳ Đang lưu..."; btn.disabled = true; }

  try {
    const drawings = activeViewerDoc.drawings || [];
    for (const docId of (activeViewerDoc.allDocIds || [activeViewerDoc.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", docId), { drawings });
    }
    if (btn) btn.innerHTML = "✅ Đã lưu!";
    setTimeout(() => { if (btn) { btn.innerHTML = origText; btn.disabled = false; } }, 1400);
  } catch (err) {
    alert("Lỗi khi lưu nét vẽ: " + err.message);
    if (btn) { btn.innerHTML = origText; btn.disabled = false; }
  }
};

// 12. Hộp Ghi chú nhỏ trong suốt ở góc
window.toggleFloatingNote = (show) => {
  const noteBox = document.getElementById('floatingNoteBox');
  const noteBtn = document.getElementById('floatingNoteBtn');
  if (!noteBox || !noteBtn) return;
  if (show) {
    noteBox.classList.remove('hidden');
    noteBtn.classList.add('hidden');
    safeSetLocal('floating_note_minimized', 'false');
  } else {
    noteBox.classList.add('hidden');
    noteBtn.classList.remove('hidden');
    safeSetLocal('floating_note_minimized', 'true');
  }
};

async function loadAndDisplayViewerFile(fileObj, targetPageNum = 1) {
  cleanupContinuousPdfObserver();
  revokeActiveViewerBlobUrls();

  activeViewerFileItem = fileObj;
  pdfState.activeViewerFileItem = fileObj;
  pdfState.activePdfPage = targetPageNum || 1;
  pdfState.activeViewerRotation = 0;
  activeDocZoom = 1.0;
  isRawTextMode = false;

  const pdfControls = document.getElementById('pdfControls'), matchedPagesBar = document.getElementById('matchedPagesBar');
  const viewerLoading = document.getElementById('viewerLoading'), viewerLoadingText = document.getElementById('viewerLoadingText');
  const pdfCanvasWrapper = document.getElementById('pdfCanvasWrapper'), otherOriginalWrapper = document.getElementById('otherOriginalWrapper');
  const rawTextWrapper = document.getElementById('rawTextWrapper'), sideBySideBtn = document.getElementById('sideBySideBtn'), switchModeBtn = document.getElementById('switchModeBtn');
  const activeFileMetaBadge = document.getElementById('activeFileMetaBadge');

  otherOriginalWrapper.style.transform = ''; otherOriginalWrapper.style.zoom = 1; rawTextWrapper.style.zoom = 1;
  const currentFileType = fileObj ? (fileObj.fileType || 'TEXT').toUpperCase() : 'TEXT';

  document.getElementById('viewerBadge').textContent = `${currentFileType} GỐC`;
  switchModeBtn.textContent = "Văn bản";
  document.getElementById('viewerDownloadBtn').onclick = () => window.downloadOrOpenFile(activeViewerDoc.id, 'download', fileObj?.fileId);

  if (activeFileMetaBadge) {
    activeFileMetaBadge.textContent = fileObj ? `${fileObj.fileName} (${(fileObj.fileSize / 1024).toFixed(0)} KB)` : "Văn bản trực tiếp";
  }

  // Tự động bật Hộp Ghi chú trong suốt ở góc nếu có text
  const noteBox = document.getElementById('floatingNoteBox');
  const noteBtn = document.getElementById('floatingNoteBtn');
  const noteContent = document.getElementById('floatingNoteContent');
  const directNotePage = (activeViewerDoc?.indexedPages || []).find(p => p.isNote);

  if (directNotePage && directNotePage.rawText && directNotePage.rawText.trim()) {
    const highlightedNote = highlightBothKeywordsInPlainText(directNotePage.rawText.trim(), pdfState.activeKw1, pdfState.activeKw2, true);
    noteContent.innerHTML = highlightedNote;
    const isMinimized = safeGetLocal('floating_note_minimized') === 'true';
    if (isMinimized) {
      noteBox.classList.add('hidden');
      noteBtn.classList.remove('hidden');
    } else {
      noteBox.classList.remove('hidden');
      noteBtn.classList.add('hidden');
    }
  } else {
    noteBox.classList.add('hidden');
    noteBtn.classList.add('hidden');
  }

  if (isAdmin()) {
    sideBySideBtn.classList.remove('hidden'); switchModeBtn.classList.remove('hidden');
    const revCb = document.getElementById('sideEditorReviewedCheckbox'); if (revCb) revCb.checked = Boolean(activeViewerDoc.textReviewed);
    if (isSideBySideOpen) {
      updateSideEditorModeButtonsUI();
      if (sideEditorMode === 'full') syncSideBySideTextareaWithFullDoc(); else syncSideBySideTextareaWithCurrentPage();
    }
  } else {
    sideBySideBtn.classList.add('hidden'); switchModeBtn.classList.add('hidden'); isSideBySideOpen = false;
    document.getElementById('sideBySideEditorPane').classList.add('hidden'); document.getElementById('sideBySideEditorPane').classList.remove('flex');
  }

  pdfControls.classList.remove('hidden'); pdfControls.classList.add('flex');
  matchedPagesBar.classList.add('hidden'); pdfCanvasWrapper.classList.add('hidden'); pdfCanvasWrapper.classList.remove('flex');
  otherOriginalWrapper.classList.add('hidden'); rawTextWrapper.classList.add('hidden'); viewerLoading.classList.remove('hidden');

  populateRawTextViewWithPageAnchors(activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  renderViewerMatchedPageChips(activeViewerDoc, targetPageNum);

  try {
    if (!fileObj || currentFileType === 'TEXT') {
      viewerLoading.classList.add('hidden'); rawTextWrapper.classList.remove('hidden');
      isRawTextMode = true; switchModeBtn.textContent = "Trang Gốc"; scrollToRawPageAnchor(targetPageNum);
      return;
    }

    const decoded = await fetchAttachedFileBinary(activeViewerDoc, fileObj.fileId, (msg) => { viewerLoadingText.textContent = msg; });
    if (!decoded) {
      viewerLoading.classList.add('hidden'); rawTextWrapper.classList.remove('hidden');
      isRawTextMode = true; switchModeBtn.textContent = "Trang Gốc"; scrollToRawPageAnchor(targetPageNum);
      return;
    }

    if (currentFileType === 'PDF') {
      viewerLoadingText.textContent = `Đang hiển thị tệp PDF Trang ${targetPageNum}...`;
      const cacheKey = `${activeViewerDoc.docGroupId || activeViewerDoc.id}_${fileObj.fileId}`;
      if (!pdfDocumentCache.has(cacheKey)) {
        const loadedPdf = await pdfjsLib.getDocument({ data: decoded.bytes.slice(0) }).promise;
        pdfDocumentCache.set(cacheKey, loadedPdf);
      }
      pdfState.activePdfInstance = pdfDocumentCache.get(cacheKey);
      pdfState.activePdfScale = await computeOptimalInitialPdfScale(pdfState.activePdfInstance, 0);

      viewerLoading.classList.add('hidden'); 
      pdfCanvasWrapper.classList.remove('hidden'); 
      pdfCanvasWrapper.classList.add('flex');
      await buildContinuousPdfPagesLayout(targetPageNum || 1, true);
    } else if (currentFileType === 'DOCX') {
      viewerLoadingText.textContent = "Đang dựng tài liệu Word...";
      otherOriginalWrapper.innerHTML = (await mammoth.convertToHtml({ arrayBuffer: decoded.bytes.buffer.slice(0) })).value;
      highlightDomElementNodes(otherOriginalWrapper, pdfState.activeKw1, pdfState.activeKw2);
      viewerLoading.classList.add('hidden'); otherOriginalWrapper.classList.remove('hidden');
      setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }); }, 120);
    } else if (['XLSX', 'XLS', 'CSV'].includes(currentFileType)) {
      viewerLoadingText.textContent = "Đang dựng bảng tính Excel...";
      const workbook = XLSX.read(decoded.bytes, { type: 'array' });
      let html = "";
      workbook.SheetNames.forEach(sName => {
        html += `<div class="mb-8"><h4 class="font-bold text-xs sm:text-sm bg-slate-800 text-white px-3.5 py-2 rounded-t">Sheet: ${escapeHtml(sName)}</h4>${XLSX.utils.sheet_to_html(workbook.Sheets[sName])}</div>`;
      });
      otherOriginalWrapper.innerHTML = html;
      highlightDomElementNodes(otherOriginalWrapper, pdfState.activeKw1, pdfState.activeKw2);
      viewerLoading.classList.add('hidden'); otherOriginalWrapper.classList.remove('hidden');
      setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }); }, 120);
    } else if (['PNG', 'JPG', 'JPEG', 'WEBP'].includes(currentFileType)) {
      const imgUrl = URL.createObjectURL(new Blob([decoded.bytes], { type: decoded.mime }));
      activeViewerBlobUrls.push(imgUrl);
      otherOriginalWrapper.innerHTML = `<div class="text-center"><img src="${imgUrl}" class="max-w-full h-auto mx-auto rounded shadow" /></div>`;
      viewerLoading.classList.add('hidden'); otherOriginalWrapper.classList.remove('hidden');
    } else {
      viewerLoading.classList.add('hidden'); rawTextWrapper.classList.remove('hidden');
      isRawTextMode = true; scrollToRawPageAnchor(targetPageNum);
    }
  } catch (err) {
    console.error("Lỗi khi mở bản gốc:", err);
    viewerLoading.classList.add('hidden'); rawTextWrapper.classList.remove('hidden');
    isRawTextMode = true; scrollToRawPageAnchor(targetPageNum);
  }
}

// 13. Cập nhật vị trí trang đang xem và đồng bộ nút bấm
pdfState.onPageChangeCallback = (newPageNum) => {
  document.querySelectorAll('.page-chip-btn').forEach(btn => {
    const isCurrent = parseInt(btn.dataset.page, 10) === newPageNum && (!btn.dataset.filename || btn.dataset.filename === activeViewerFileItem?.fileName);
    const isDistant = btn.dataset.distant === "1";
    btn.className = isCurrent 
      ? "page-chip-btn bg-amber-400 text-slate-950 font-extrabold px-2 sm:px-2.5 py-0.5 rounded text-[11px] sm:text-xs shadow shrink-0 cursor-pointer" 
      : `page-chip-btn ${isDistant ? 'bg-slate-900 text-slate-400 border-slate-800' : 'bg-slate-800 text-slate-200 border-slate-700'} hover:bg-slate-700 border px-2 sm:px-2.5 py-0.5 rounded text-[11px] sm:text-xs shrink-0 cursor-pointer`;
  });
  const slotEl = document.getElementById(`pdf-page-slot-${newPageNum}`), countBadge = document.getElementById('pageHighlightCountBadge');
  if (pdfState.activeKw1 || pdfState.activeKw2) {
    countBadge.classList.remove('hidden');
    const hlCount = slotEl && slotEl.dataset.hlCount !== undefined ? parseInt(slotEl.dataset.hlCount, 10) : null;
    countBadge.textContent = hlCount !== null && hlCount > 0 ? `Trang ${newPageNum}: ${hlCount} vị trí` : `Trang ${newPageNum}`;
  } else countBadge.classList.add('hidden');
};

function renderViewerMatchedPageChips(item, activePage) {
  const bar = document.getElementById('matchedPagesBar'), list = document.getElementById('matchedPagesList');
  activeRankedMatchedPages = [];
  const q1 = parseSearchBoxQuery(pdfState.activeKw1), q2 = parseSearchBoxQuery(pdfState.activeKw2);
  if (q1.terms.length === 0 && q2.terms.length === 0) { bar.classList.add('hidden'); return; }

  const matchMeta = currentSearchMatchedDocsMap.get(item.id);
  if (matchMeta && Array.isArray(matchMeta.rankedPages) && matchMeta.rankedPages.length > 0) {
    activeRankedMatchedPages = matchMeta.rankedPages;
  } else {
    const allTerms = [...q1.terms, ...q2.terms], scored = [];
    (item.indexedPages || []).forEach(p => {
      const groups = []; let ok = true;
      for (const t of allTerms) {
        const res = findTermOccurrencesInPage(p, t);
        if (res.hits.length === 0) { ok = false; break; }
        groups.push(res.hits);
      }
      if (ok) {
        const cl = findBestProximityCluster(p.rawText, groups);
        if (cl) {
          const b1Ex = groups[0] ? groups[0].some(h => h.isExact) : false;
          const b2Ex = groups[allTerms.length - 1] ? groups[allTerms.length - 1].some(h => h.isExact) : false;
          scored.push({
            pageNum: p.pageNum, pageObj: p,
            score: computeProximityPageScore({ cluster: cl, totalTerms: allTerms.length, box1Exact: b1Ex, box2Exact: b2Ex, bm25Secondary: 1, isCrossPage: false }).score,
            isCloseMatch: cl.gapWords <= PROXIMITY_CLOSE_WORDS || allTerms.length <= 1, gapWords: cl.gapWords
          });
        }
      }
    });
    scored.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
    activeRankedMatchedPages = scored;
  }

  if (activeRankedMatchedPages.length === 0) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');

  list.innerHTML = activeRankedMatchedPages.map((rp, idx) => {
    const isCurrent = rp.pageNum === activePage && (!rp.pageObj?.fileName || rp.pageObj.fileName === activeViewerFileItem?.fileName);
    const isBest = idx === 0, isDistant = !rp.isCloseMatch;
    const cls = isCurrent 
      ? 'bg-amber-400 text-slate-950 font-extrabold shadow' 
      : (isDistant ? 'bg-slate-900 text-slate-400 border border-slate-800 hover:bg-slate-800' : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700');
    const chipLabel = rp.pageObj?.displayLabel || `Trang ${rp.pageNum}`;
    const matchingFileObj = (item.filesList || []).find(f => f.fileName === rp.pageObj?.fileName);
    const targetFileIdParam = matchingFileObj ? matchingFileObj.fileId : '';

    return `<button type="button" data-page="${rp.pageNum}" data-filename="${escapeHtml(rp.pageObj?.fileName || '')}" data-distant="${isDistant ? '1' : '0'}" onclick="window.goToMatchedPosition(${rp.pageNum}, '${targetFileIdParam}')" class="page-chip-btn ${cls} px-2 sm:px-2.5 py-0.5 rounded text-[11px] sm:text-xs transition shrink-0 cursor-pointer">${isBest ? '★ ' : ''}${escapeHtml(chipLabel)}</button>`;
  }).join('');
}

window.goToMatchedPosition = async (pageNum, targetFileId) => {
  if (targetFileId && activeViewerFileItem?.fileId !== targetFileId) {
    await window.switchViewerAttachedFile(targetFileId);
  }
  await window.goToPdfPage(pageNum);
};

function populateRawTextViewWithPageAnchors(item, kw1, kw2) {
  let fullHtml = "";
  (item.indexedPages || []).forEach(p => {
    const tagLabel = p.displayLabel || p.pageLabel;
    fullHtml += `<div id="raw-page-${p.pageNum}" class="mb-8 pb-6 border-b border-slate-200 last:border-b-0"><div class="bg-slate-800 text-amber-300 font-bold px-3 py-1 rounded-md mb-3 inline-block text-xs shadow-sm">${escapeHtml(tagLabel)}</div><div class="text-slate-800 leading-relaxed">${highlightBothKeywordsInPlainText(p.rawText, kw1, kw2, true)}</div></div>`;
  });
  document.getElementById('rawTextWrapper').innerHTML = fullHtml;
}

function scrollToRawPageAnchor(pageNum) {
  setTimeout(() => {
    const wrapper = document.getElementById('rawTextWrapper'), pageDiv = document.getElementById(`raw-page-${pageNum}`);
    if (pageDiv) { const m = pageDiv.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center' }); else pageDiv.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (wrapper) { const m = wrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }, 100);
}

// Nhảy trang trên bản PDF & đổi màu nút vàng
window.goToPdfPage = async (val) => {
  const p = parseInt(val, 10); if (isNaN(p)) return;
  pdfState.activePdfPage = p;

  if (pdfState.onPageChangeCallback) {
    pdfState.onPageChangeCallback(p);
  }

  try {
    if (activeViewerDoc) {
      safeSetLocal('viewer_last_state', JSON.stringify({ docId: activeViewerDoc.id, targetPageNum: p, targetFileId: activeViewerFileItem?.fileId }));
      window.location.hash = `#doc=${activeViewerDoc.id}&page=${p}&file=${activeViewerFileItem?.fileId || ''}`;
    }
  } catch (e) {}

  if (!isRawTextMode && pdfState.activePdfInstance) {
    const clamped = Math.max(1, Math.min(p, pdfState.activePdfInstance.numPages));
    const slotEl = document.getElementById(`pdf-page-slot-${clamped}`);
    const viewerScrollEl = document.getElementById('viewerScrollContainer');
    if (slotEl && viewerScrollEl) {
      pdfState.isProgrammaticScrolling = true;
      viewerScrollEl.scrollTo({ top: Math.max(0, slotEl.offsetTop - 15), behavior: 'smooth' });
      setTimeout(() => { pdfState.isProgrammaticScrolling = false; }, 800);
      await renderSinglePdfPageSlot(clamped, true);
    }
  } else {
    scrollToRawPageAnchor(p);
  }
};

window.closeViewerModal = () => {
  cleanupContinuousPdfObserver();
  revokeActiveViewerBlobUrls();
  const m = document.getElementById('originalViewerModal');
  m.classList.add('hidden'); m.classList.remove('flex');

  const noteBox = document.getElementById('floatingNoteBox');
  const noteBtn = document.getElementById('floatingNoteBtn');
  if (noteBox) noteBox.classList.add('hidden');
  if (noteBtn) noteBtn.classList.add('hidden');

  window.closeSelectionToolbar();
  window.toggleDrawingMode(false);

  try {
    safeSetLocal('viewer_last_state', '');
    history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch (e) {}
};

function applyNonPdfZoomAndRotation() {
  const ow = document.getElementById('otherOriginalWrapper'), rw = document.getElementById('rawTextWrapper');
  ow.style.zoom = activeDocZoom; rw.style.zoom = activeDocZoom;
  document.getElementById('pdfZoomLabel').textContent = `${Math.round(activeDocZoom * 100)}%`;
}

window.zoomPdf = async (delta) => {
  if ((activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !isRawTextMode) {
    const oldScale = pdfState.activePdfScale, newScale = Math.max(0.35, Math.min(3.5, Number((oldScale + delta).toFixed(2))));
    if (newScale === oldScale) return;
    pdfState.activePdfScale = newScale;
    applyLivePdfSlotsScale(newScale);
    scheduleSharpPdfReRenderAtCurrentScale();
  } else {
    activeDocZoom = Math.max(0.5, Math.min(3.0, Number((activeDocZoom + delta).toFixed(2))));
    applyNonPdfZoomAndRotation();
  }
};

window.resetViewerZoom = async () => {
  if ((activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !isRawTextMode) {
    pdfState.activePdfScale = await computeOptimalInitialPdfScale(pdfState.activePdfInstance, 0);
    applyLivePdfSlotsScale(pdfState.activePdfScale);
    scheduleSharpPdfReRenderAtCurrentScale();
  } else {
    activeDocZoom = 1.0;
    applyNonPdfZoomAndRotation();
  }
};

window.toggleViewerMode = () => {
  if (!isAdmin()) return;
  const pdfW = document.getElementById('pdfCanvasWrapper'), otherW = document.getElementById('otherOriginalWrapper'), rawW = document.getElementById('rawTextWrapper'), btn = document.getElementById('switchModeBtn');
  isRawTextMode = !isRawTextMode;
  if (isRawTextMode) {
    pdfW.classList.add('hidden'); pdfW.classList.remove('flex'); otherW.classList.add('hidden'); rawW.classList.remove('hidden');
    btn.textContent = "Trang Gốc";
    document.getElementById('pdfZoomLabel').textContent = `${Math.round(activeDocZoom * 100)}%`;
    scrollToRawPageAnchor(pdfState.activePdfPage);
  } else {
    rawW.classList.add('hidden');
    if ((activeViewerFileItem?.fileType || '').toUpperCase() === 'PDF' && pdfState.activePdfInstance) {
      pdfW.classList.remove('hidden'); pdfW.classList.add('flex');
      document.getElementById('pdfZoomLabel').textContent = `${Math.round(pdfState.activePdfScale * 100)}%`;
      const curSlot = document.getElementById(`pdf-page-slot-${pdfState.activePdfPage}`);
      if (curSlot) curSlot.scrollIntoView({ behavior: 'auto', block: 'start' });
    } else {
      otherW.classList.remove('hidden');
      document.getElementById('pdfZoomLabel').textContent = `${Math.round(activeDocZoom * 100)}%`;
    }
    btn.textContent = "Văn bản";
  }
};

window.deleteDocument = async (id) => {
  if (!isAdmin()) return;
  const item = allDocuments.find(x => x.id === id); if (!item) return;
  if (!confirm(`Bạn có chắc muốn xóa vĩnh viễn bài đăng "${item.title}" và toàn bộ tệp đính kèm không?`)) return;
  try {
    for (const docId of (item.allDocIds || [id])) await deleteDoc(doc(db, "tai_lieu_trien_khai", docId));
    if (item.docGroupId) {
      const snap = await getDocs(query(fileChunksColRef, where("docGroupId", "==", item.docGroupId)));
      for (const chunkDoc of snap.docs) await deleteDoc(doc(db, "tai_lieu_file_chunks", chunkDoc.id));
      binaryCache.clear(); pdfDocumentCache.clear();
    }
    await loadDocuments();
  } catch (err) { alert("Lỗi khi xóa: " + err.message); }
};

// Khởi chạy phân quyền ban đầu và trình quét chọn chữ
applyRolePermissionsUI();
setupTextSelectionListener();
