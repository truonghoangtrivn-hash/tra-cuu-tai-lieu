// ========================================================
// FILE: js/app.js
// BƯỚC 9: NHẠC TRƯỞNG ĐIỀU PHỐI TRUNG TÂM TOÀN HỆ THỐNG
// Đồng bộ Firestore, xác thực tài khoản, đăng bài đa tệp & rà soát OCR
// ========================================================

import { 
  app, auth, db, colRef, fileChunksColRef, folderConfigDocRef,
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
  updateCustomFolders 
} from "./state.js";

import { 
  renderFolderTree, getFileBadgeMini, renderPostFilesBadgePills,
  updateMoveFolderDropdown 
} from "./folder-tree.js";

import { 
  renderSearchHistoryDatalists, saveSearchTermToHistory, performSearch 
} from "./search.js";

import { 
  loadAndDisplayViewerFile, renderViewerAttachedFilesTabs, scrollToRawPageAnchor 
} from "./viewer.js";

import "./drawing.js"; // Nạp bộ công cụ bút vẽ, khoanh hộp, Undo/Redo

import { 
  setupTextSelectionListener, updateViewerNotesCountBadge 
} from "./notes.js";

import { 
  extractPDFBufferWithSmartOCR, extractImageFileWithSuperOCR, readFileAsDataURL 
} from "./pdf-engine.js";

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
const totalDocsCountBadge = document.getElementById('totalDocsCountBadge');

document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

// 2. Phân quyền Người dùng & Quản trị viên (Admin / User)
function applyRolePermissionsUI() {
  const loginOverlay = document.getElementById('loginOverlay');
  const roleBadge = document.getElementById('userRoleBadge');
  const headerUploadBtn = document.getElementById('headerUploadBtn');
  const headerOcrReviewBtn = document.getElementById('headerOcrReviewBtn');
  const btnCreateFolderMain = document.getElementById('btnCreateFolderMain');
  const treeFooterHint = document.getElementById('treeFooterHint');
  const sideBySideBtn = document.getElementById('sideBySideBtn');
  const switchModeBtn = document.getElementById('switchModeBtn');
  const sidePane = document.getElementById('sideBySideEditorPane');
  const viewerEditPostBtn = document.getElementById('viewerEditPostBtn');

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
    if (headerOcrReviewBtn) { headerOcrReviewBtn.classList.remove('hidden'); headerOcrReviewBtn.classList.add('flex'); }
    if (btnCreateFolderMain) btnCreateFolderMain.classList.remove('hidden');
    if (treeFooterHint) treeFooterHint.textContent = "Kéo thả tên bài đăng vào thư mục để di chuyển";
    if (sideBySideBtn) sideBySideBtn.classList.remove('hidden');
    if (switchModeBtn) switchModeBtn.classList.remove('hidden');
    if (viewerEditPostBtn) viewerEditPostBtn.classList.remove('hidden');
    updatePendingOcrReviewBadge();
  } else {
    if (roleBadge) {
      roleBadge.textContent = "👤 User";
      roleBadge.className = "inline-flex items-center text-[11px] sm:text-xs bg-slate-800 text-sky-300 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full font-bold border border-slate-700";
    }
    if (headerUploadBtn) { headerUploadBtn.classList.add('hidden'); headerUploadBtn.classList.remove('flex'); }
    if (headerOcrReviewBtn) { headerOcrReviewBtn.classList.add('hidden'); headerOcrReviewBtn.classList.remove('flex'); }
    if (btnCreateFolderMain) btnCreateFolderMain.classList.add('hidden');
    if (treeFooterHint) treeFooterHint.textContent = "Chọn thư mục hoặc nhấn vào bài đăng để xem";
    if (sideBySideBtn) sideBySideBtn.classList.add('hidden');
    if (switchModeBtn) switchModeBtn.classList.add('hidden');
    if (viewerEditPostBtn) viewerEditPostBtn.classList.add('hidden');
    state.isSideBySideOpen = false;
    if (sidePane) { sidePane.classList.add('hidden'); sidePane.classList.remove('flex'); }
    window.closeOcrReviewModal();
  }
  renderFolderTree(); 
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
  if (window.closeOcrReviewModal) window.closeOcrReviewModal(); 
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

// 4. Phân tích tiêu đề trang và phân giải nội dung tệp
function isPdfOrImageDoc(d) {
  const types = (d?.filesList || []).map(f => (f.fileType || "").toUpperCase());
  if (types.some(t => ['PDF', 'PNG', 'JPG', 'JPEG', 'WEBP'].includes(t))) return true;
  return ['PDF', 'PNG', 'JPG', 'JPEG', 'WEBP'].includes((d?.fileType || "").toUpperCase());
}

function updatePendingOcrReviewBadge() {
  const badge = document.getElementById('pendingOcrReviewBadge');
  if (badge) {
    badge.textContent = `${state.allDocuments.filter(d => isPdfOrImageDoc(d) && !d.textReviewed).length}`;
  }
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

// 5. Đồng bộ toàn bộ dữ liệu từ Firestore
export async function loadDocuments() {
  if (!auth.currentUser) return;
  if (statusBadge) statusBadge.textContent = "Đang đồng bộ..."; 
  if (errorBox) errorBox.classList.add('hidden');

  try {
    const [snapshotRes, folderSnapRes] = await Promise.allSettled([getDocs(colRef), getDoc(folderConfigDocRef)]);
    if (snapshotRes.status === 'rejected') throw snapshotRes.reason;
    if (folderSnapRes.status === 'fulfilled' && folderSnapRes.value.exists()) {
      const cloudFolders = folderSnapRes.value.data()?.folders;
      if (Array.isArray(cloudFolders) && cloudFolders.length > 0) {
        updateCustomFolders(cloudFolders);
      }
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
        ex.allDocIds.push(item.id); 
        ex.parts.push({ index: inferredPartIdx, text: item.content || "" });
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
    const loadedDocs = Array.from(groupedMap.values()).map(group => {
      group.parts.sort((a, b) => a.index - b.index);
      group.content = cleanAndNormalizeVietnameseText(group.parts.map(p => p.text).join("\n"));
      group.nfcTitle = toVietnameseLowerNFC(group.title); 
      group.asciiTitle = removeAccents(group.title);
      group.indexedPages = buildPreIndexedPages(group.content);
      group.indexedPages.forEach(p => { sumLengths += p.length; countPages++; });
      if (group.category && !state.customFolders.includes(group.category)) {
        state.customFolders.push(group.category);
      }
      state.openFoldersState.add(group.category);
      return group;
    });

    state.totalPagesGlobal = Math.max(1, countPages);
    state.avgPageLengthGlobal = countPages > 0 ? (sumLengths / countPages) : 1200;
    loadedDocs.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    setAllDocuments(loadedDocs);

    if (state.customFolders.length === 0) state.customFolders = ["Tài liệu chung"];
    state.customFolders.forEach(f => state.openFoldersState.add(f));
    safeSetLocal('my_custom_folders_v42', JSON.stringify(state.customFolders));

    if (totalDocsCountBadge) totalDocsCountBadge.textContent = `${state.allDocuments.length}`;
    if (statusBadge) {
      statusBadge.textContent = `Đã đồng bộ (${state.allDocuments.length} bài đăng)`;
      statusBadge.className = "hidden md:inline-flex items-center text-xs bg-emerald-950/80 text-emerald-300 px-3 py-1.5 rounded-full font-semibold border border-emerald-700/60";
    }

    if (isAdmin()) {
      updatePendingOcrReviewBadge();
      const reviewModal = document.getElementById('ocrReviewModal');
      if (reviewModal && !reviewModal.classList.contains('hidden')) window.renderOcrReviewList();
    }

    renderFolderTree(); 
    performSearch();
    renderSearchHistoryDatalists();
    restoreViewerPositionOnRefresh();

  } catch (err) {
    if (statusBadge) statusBadge.textContent = "Lỗi kết nối";
    if (errorBox) {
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

// 6. Xử lý Đăng bài đa tệp, dán text trực tiếp & trích xuất dữ liệu
export function renderUploadQueueUI() {
  const sec = document.getElementById('selectedFilesSection');
  const listEl = document.getElementById('selectedFilesList');
  const countEl = document.getElementById('selectedFilesCount');
  const totalSizeBadge = document.getElementById('queueTotalSizeBadge');
  const footerSummary = document.getElementById('uploadSummaryFooter');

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
    saveBtn.textContent = anyProcessing ? "Đang xử lý tệp..." : (state.editingPostDocId ? "Lưu thay đổi bài đăng" : "Lưu bài đăng");
  }

  listEl.innerHTML = state.uploadFilesQueue.map((item, idx) => {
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

  if (footerSummary) {
    footerSummary.textContent = anyProcessing ? "Đang trích xuất dữ liệu các tệp đính kèm..." : `Đã sẵn sàng lưu ${state.uploadFilesQueue.length} tệp đính kèm`;
  }
}

window.removeUploadFileFromQueue = (idx) => {
  if (!isAdmin()) return;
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

    for (const file of files) {
      const ext = file.name.split('.').pop().toLowerCase();
      const itemObj = {
        fileId: "f_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
        file, name: file.name, size: file.size, type: ext.toUpperCase(),
        base64Full: "", extractedText: "", status: "processing", statusMsg: "Đang đọc tệp..."
      };
      state.uploadFilesQueue.push(itemObj);
      renderUploadQueueUI();

      try {
        itemObj.base64Full = await readFileAsDataURL(file);
        if (mySession !== state.activeUploadSessionId) return;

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
    }
  } catch (err) {
    alert("Trình duyệt chặn truy cập Clipboard tự động. Bạn vui lòng bấm chuột vào ô và nhấn phím Ctrl + V để dán!");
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

function buildMergedQueueText() {
  let combined = "";
  const directNote = cleanAndNormalizeVietnameseText(docContent ? docContent.value.trim() : "");
  if (directNote) {
    combined += `[Ghi chú văn bản]\n${directNote}\n\n`;
  }
  state.uploadFilesQueue.forEach(f => {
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
  if (ta) ta.value = buildMergedQueueText();
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
};

window.closeEditAllTextModal = () => {
  const m = document.getElementById('editAllTextModal');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
};

window.saveEditAllTextModal = () => {
  const ta = document.getElementById('editAllTextarea');
  if (!ta) return;
  const fullEdited = ta.value;
  const noteMatch = fullEdited.match(/\[Ghi chú văn bản\]([\s\S]*?)(?=\[Tệp:|$)/i);
  if (noteMatch && docContent) {
    docContent.value = noteMatch[1].trim();
    if (charCount) charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
  }

  state.uploadFilesQueue.forEach(f => {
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
  const item = state.allDocuments.find(x => x.id === docId);
  if (!item) return;

  state.editingPostDocId = docId;
  state.uploadSessionCounter++;
  state.activeUploadSessionId = state.uploadSessionCounter;

  const mainHeading = document.getElementById('uploadModalMainHeading');
  const subHeading = document.getElementById('uploadModalSubHeading');
  if (mainHeading) mainHeading.textContent = `✏️ Chỉnh sửa Bài đăng: "${item.title}"`;
  if (subHeading) subHeading.textContent = "Thêm/bớt tệp đính kèm, sửa hộp text trực tiếp và cập nhật bài đăng";
  if (saveBtn) saveBtn.textContent = "Lưu thay đổi bài đăng";

  if (docTitle) docTitle.value = item.title;
  window.updateUploadFolderDropdown(item.category || "Tài liệu chung");

  const notePage = (item.indexedPages || []).find(p => p.isNote);
  if (docContent) {
    docContent.value = notePage ? notePage.rawText.trim() : "";
    if (charCount) charCount.textContent = `${docContent.value.length.toLocaleString()} ký tự`;
  }

  const revCb = document.getElementById('uploadMarkReviewedCheckbox');
  if (revCb) revCb.checked = Boolean(item.textReviewed);

  state.uploadFilesQueue = (item.filesList || []).map(f => {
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
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
};

function resetUploadFormFields() {
  state.editingPostDocId = null;
  const mainHeading = document.getElementById('uploadModalMainHeading');
  const subHeading = document.getElementById('uploadModalSubHeading');
  if (mainHeading) mainHeading.textContent = "Đăng tải Bài đăng & Đa tệp Tài liệu lên Đám mây";
  if (subHeading) subHeading.textContent = "Đính kèm đồng thời nhiều tài liệu: PDF, Word, Excel, Ảnh, Text trực tiếp...";
  if (saveBtn) saveBtn.textContent = "Lưu bài đăng";
  if (docTitle) docTitle.value = ""; 
  if (docContent) docContent.value = ""; 
  if (fileInput) fileInput.value = "";
  state.uploadFilesQueue = [];
  const uTxt = document.getElementById('uploadTxtFileInput'); 
  if (uTxt) uTxt.value = "";
  const revCb = document.getElementById('uploadMarkReviewedCheckbox'); 
  if (revCb) revCb.checked = false;
  if (charCount) charCount.textContent = "0 ký tự";
  renderUploadQueueUI();
  if (saveBtn) saveBtn.disabled = false;
}

window.openUploadModal = async () => {
  if (!isAdmin()) return;
  state.uploadSessionCounter++; 
  state.activeUploadSessionId = state.uploadSessionCounter; 
  state.saveAbortRequested = true;
  resetUploadFormFields(); 
  window.updateUploadFolderDropdown();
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

window.updateUploadFolderDropdown = (selectedVal) => {
  if (!docCategorySelect) return;
  docCategorySelect.innerHTML = state.customFolders.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  if (selectedVal && state.customFolders.includes(selectedVal)) docCategorySelect.value = selectedVal;
  else if (state.currentSelectedFolder !== 'ALL' && state.customFolders.includes(state.currentSelectedFolder)) docCategorySelect.value = state.currentSelectedFolder;
};

// 7. Lưu bài đăng lên Firestore đám mây (Chia nhỏ tệp Chunk an toàn)
if (saveBtn) {
  saveBtn.addEventListener('click', async () => {
    if (!isAdmin()) return;
    let title = docTitle ? docTitle.value.trim() : "";
    const directNote = cleanAndNormalizeVietnameseText(docContent ? docContent.value.trim() : "");
    const category = docCategorySelect ? (docCategorySelect.value || "Tài liệu chung") : "Tài liệu chung";
    const isReviewed = Boolean(document.getElementById('uploadMarkReviewedCheckbox')?.checked);

    if (state.uploadFilesQueue.length === 0 && !directNote) {
      alert("Vui lòng đính kèm ít nhất một tệp tài liệu hoặc nhập nội dung văn bản trực tiếp trước khi lưu!");
      return;
    }

    if (!title) {
      title = state.uploadFilesQueue.length > 0 ? state.uploadFilesQueue[0].name.replace(/\.[^/.]+$/, "") : ("Bài đăng " + new Date().toLocaleDateString('vi-VN'));
    }

    const mySaveSessionId = state.activeUploadSessionId;
    state.saveAbortRequested = false; 
    saveBtn.disabled = true;

    try {
      const isEditing = Boolean(state.editingPostDocId);
      const existingDoc = isEditing ? state.allDocuments.find(x => x.id === state.editingPostDocId) : null;
      const docGroupId = isEditing ? (existingDoc?.docGroupId || ("doc_" + Date.now())) : ("doc_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7));
      const nowStr = new Date().toLocaleString('vi-VN'), baseMs = isEditing ? (existingDoc?.createdAtMs || Date.now()) : Date.now();

      const savedFilesMetaList = [];
      for (let fIdx = 0; fIdx < state.uploadFilesQueue.length; fIdx++) {
        const fItem = state.uploadFilesQueue[fIdx];
        const fileChunkKey = `${docGroupId}_${fItem.fileId}`;
        let totalChunks = 0;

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

      let combinedFullContent = "";
      if (directNote) {
        combinedFullContent += `[Ghi chú văn bản]\n${directNote}\n\n`;
      }
      state.uploadFilesQueue.forEach(fItem => {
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
      for (let i = 0; i < combinedFullContent.length; i += MAX_TEXT_CHARS) {
        textChunks.push(combinedFullContent.substring(i, i + MAX_TEXT_CHARS));
      }
      if (textChunks.length === 0) textChunks.push("");

      if (isEditing && existingDoc) {
        for (const oldMainId of (existingDoc.allDocIds || [existingDoc.id])) {
          try { await deleteDoc(doc(db, "tai_lieu_trien_khai", oldMainId)); } catch (e) {}
        }
      }

      for (let tIdx = 0; tIdx < textChunks.length; tIdx++) {
        if (state.saveAbortRequested || mySaveSessionId !== state.activeUploadSessionId) throw new Error('UPLOAD_CANCELED');
        saveBtn.textContent = `Lưu bài đăng (${tIdx + 1}/${textChunks.length})...`;
        await addDoc(colRef, {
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
      }

      state.openFoldersState.add(category);
      if (mySaveSessionId === state.activeUploadSessionId) await window.closeUploadModal();
      await loadDocuments();
    } catch (err) {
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

// 8. Cửa sổ Rà soát & Cập nhật text OCR (OCR Review Modal)
window.openOcrReviewModal = () => {
  if (!isAdmin()) return;
  const m = document.getElementById('ocrReviewModal');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
  window.renderOcrReviewList();
};

window.closeOcrReviewModal = () => {
  const m = document.getElementById('ocrReviewModal');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
};

window.setOcrReviewFilter = (filter = 'pending') => {
  state.ocrReviewFilter = filter;
  const tabPending = document.getElementById('ocrTabPending');
  const tabDone = document.getElementById('ocrTabDone');
  const tabAll = document.getElementById('ocrTabAll');

  [tabPending, tabDone, tabAll].forEach(t => {
    if (t) {
      t.className = "px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-slate-600 border border-slate-300 hover:bg-slate-100 cursor-pointer transition";
    }
  });

  if (filter === 'pending' && tabPending) tabPending.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-white shadow-sm cursor-pointer transition";
  if (filter === 'done' && tabDone) tabDone.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white shadow-sm cursor-pointer transition";
  if (filter === 'all' && tabAll) tabAll.className = "px-3 py-1.5 rounded-lg text-xs font-bold bg-sky-600 text-white shadow-sm cursor-pointer transition";

  window.renderOcrReviewList();
};

window.renderOcrReviewList = () => {
  const container = document.getElementById('ocrReviewListContainer');
  const searchInput = document.getElementById('ocrReviewSearchInput');
  if (!container) return;

  const filterText = (searchInput?.value || "").toLowerCase().trim();
  const pdfAndImgDocs = state.allDocuments.filter(d => isPdfOrImageDoc(d));

  const pendingCount = pdfAndImgDocs.filter(d => !d.textReviewed).length;
  const doneCount = pdfAndImgDocs.filter(d => d.textReviewed).length;

  const tabP = document.getElementById('ocrTabPending');
  const tabD = document.getElementById('ocrTabDone');
  const tabA = document.getElementById('ocrTabAll');
  if (tabP) tabP.textContent = `Chưa cập nhật (${pendingCount})`;
  if (tabD) tabD.textContent = `Đã cập nhật (${doneCount})`;
  if (tabA) tabA.textContent = `Tất cả (${pdfAndImgDocs.length})`;

  let list = pdfAndImgDocs.filter(d => {
    if (state.ocrReviewFilter === 'pending') return !d.textReviewed;
    if (state.ocrReviewFilter === 'done') return d.textReviewed;
    return true;
  });

  if (filterText) {
    list = list.filter(d => (d.title || "").toLowerCase().includes(filterText) || (d.category || "").toLowerCase().includes(filterText));
  }

  if (list.length === 0) {
    container.innerHTML = `<div class="text-xs text-slate-500 italic text-center py-12 bg-white rounded-xl border border-slate-200">Không có tài liệu nào trong mục này.</div>`;
    return;
  }

  container.innerHTML = list.map(d => {
    const isDone = Boolean(d.textReviewed);
    const badgeHtml = isDone 
      ? `<span class="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300">✅ Đã cập nhật text</span>`
      : `<span class="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">⏳ Chưa chuẩn hóa OCR</span>`;

    return `
      <div class="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 shadow-sm hover:border-sky-400 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex items-center gap-2">
            ${renderPostFilesBadgePills(d.filesList)}
            <h4 class="font-bold text-xs sm:text-sm text-slate-900 truncate">${escapeHtml(d.title)}</h4>
          </div>
          <p class="text-[11px] text-slate-500">Thư mục: <strong class="text-sky-700">${escapeHtml(d.category || 'Tài liệu chung')}</strong> • Ngày đăng: ${escapeHtml(d.createdAt || '')}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          ${badgeHtml}
          <button type="button" onclick="window.closeOcrReviewModal(); window.openOriginalAtPage('${d.id}', 1); if(!state.isSideBySideOpen) window.toggleSideBySideEditor();" class="h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs shadow-sm transition cursor-pointer">Mở & Sửa text</button>
        </div>
      </div>`;
  }).join('');
};

// 9. Xóa tài liệu vĩnh viễn
window.deleteDocument = async (id) => {
  if (!isAdmin()) return;
  const item = state.allDocuments.find(x => x.id === id); 
  if (!item) return;
  if (!confirm(`Bạn có chắc muốn xóa vĩnh viễn bài đăng "${item.title}" và toàn bộ tệp đính kèm không?`)) return;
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

// Khởi chạy phân quyền ban đầu và bộ lắng nghe bôi đen chữ
applyRolePermissionsUI();
setupTextSelectionListener();
