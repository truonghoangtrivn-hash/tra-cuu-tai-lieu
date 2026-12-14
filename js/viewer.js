// ========================================================
// FILE: js/viewer.js
// NÂNG CẤP ĐẶC TRỊ: LUÔN CĂN CHÍNH GIỮA HIGHLIGHT KHI CHUYỂN CHIP TRANG
// 1. Bấm vào bất kỳ chip nào (Trang 74, 28, 72, 73...) -> Ô highlight luôn nằm ngay giữa màn hình
// 2. Không cần phải cuộn tay tìm kiếm kể cả khi từ khóa nằm ở đáy trang
// 3. Khóa neo chống trôi trang và giữ nguyên độ lớn 120%
// ========================================================

import { 
  db, fileChunksColRef, getDocs, query, where, doc, deleteDoc, addDoc,
  binaryCache, pdfDocumentCache, base64DataUrlToUint8Array, MAX_BASE64_CHARS,
  safeGetLocal, safeSetLocal, cleanAndNormalizeVietnameseText, 
  escapeHtml 
} from "./firebase-config.js";

import { state, isAdmin, revokeViewerBlobUrls } from "./state.js";
import { renderFolderTree, getFileBadgeMini } from "./folder-tree.js";

import { 
  STRICT_PROXIMITY_WORDS, parseSearchBoxQuery, findBestProximityCluster, 
  computeProximityPageScore, findTermOccurrencesInPage, 
  highlightBothKeywordsInPlainText, highlightDomElementNodes 
} from "./search-engine.js";

import { 
  pdfState, computeOptimalInitialPdfScale, buildContinuousPdfPagesLayout, 
  renderSinglePdfPageSlot, cleanupContinuousPdfObserver, 
  applyLivePdfSlotsScale, scheduleSharpPdfReRenderAtCurrentScale,
  updateActivePageIndicators, removeWatermarkFromPdfBytes 
} from "./pdf-engine.js";

import { setupDrawingInteractionsForSlot } from "./drawing.js";
import { getBinaryFromLocalDb, saveBinaryToLocalDb } from "./db-cache.js";

let inDocMatchingPagesList = [];
let inDocCurrentMatchIndex = -1;
let userExplicitlyClosedFloatingNote = false;

let activeViewerLoadSessionId = 0;

let isPinchingNow = false;
let isTouchFlingLocked = false;
let pinchLockTimer = null;
let initialPinchDistance = 0;
let initialScaleOnPinch = 1.0;
let lastPinchRatio = 1.0;

let pinchTouchOriginScrollTop = 0;
let pinchTouchOriginScrollLeft = 0;
let pinchFocalOffsetY = 0;
let pinchFocalOffsetX = 0;

let currentCleanedPdfBytes = null;

function getActiveViewerContentWrapper() {
  const isPdf = ((state.activeViewerFileItem?.fileType || 'PDF').toUpperCase() === 'PDF') && !state.isRawTextMode;
  if (isPdf) return document.getElementById('pdfCanvasWrapper');
  if (state.isRawTextMode) return document.getElementById('rawTextWrapper');
  const otherW = document.getElementById('otherOriginalWrapper');
  if (otherW && !otherW.classList.contains('hidden')) return otherW;
  return document.getElementById('rawTextWrapper') || otherW;
}

// 1. TẢI DỮ LIỆU TỆP
export async function fetchAttachedFileBinary(docItem, fileId, onProgress) {
  const gId = docItem.docGroupId || docItem.id;
  const cacheKey = `${gId}_${fileId || 'main'}`;

  // Tầng 1: RAM cache
  if (binaryCache.has(cacheKey)) return binaryCache.get(cacheKey);
  if (binaryCache.has(gId)) return binaryCache.get(gId);

  // Tầng 2: IndexedDB
  try {
    const localCached = await getBinaryFromLocalDb(cacheKey);
    if (localCached && localCached.bytes && localCached.bytes.byteLength >= 50) {
      binaryCache.set(cacheKey, localCached);
      return localCached;
    }
  } catch (e) {}

  const targetFile = (docItem.filesList || []).find(f => f.fileId === fileId);
  if (targetFile && targetFile.fileData) {
    const decoded = base64DataUrlToUint8Array(targetFile.fileData);
    binaryCache.set(cacheKey, decoded); 
    saveBinaryToLocalDb(cacheKey, decoded.bytes, decoded.mime);
    return decoded;
  }

  if (docItem.fileData) {
    const decoded = base64DataUrlToUint8Array(docItem.fileData);
    binaryCache.set(cacheKey, decoded); 
    saveBinaryToLocalDb(cacheKey, decoded.bytes, decoded.mime);
    return decoded;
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

  let targetChunksDocs = snap.docs;
  if (fileId && fileId !== 'file_legacy') {
    const filteredByFile = targetChunksDocs.filter(d => d.data()?.fileId === fileId);
    if (filteredByFile.length > 0) targetChunksDocs = filteredByFile;
  }

  const fullBase64 = targetChunksDocs
    .map(d => d.data())
    .sort((a, b) => a.chunkIndex - b.chunkIndex)
    .map(c => c.data)
    .join("");

  const decoded = base64DataUrlToUint8Array(fullBase64);
  binaryCache.set(cacheKey, decoded);

  saveBinaryToLocalDb(cacheKey, decoded.bytes, decoded.mime);
  return decoded;
}

// 2. Tải về máy
window.downloadOrOpenFile = async (docId, mode = 'download', specificFileId = null) => {
  const item = state.allDocuments.find(x => x.id === docId); 
  if (!item) return;
  const fList = item.filesList || [];
  const fileIdToGet = specificFileId || (state.activeViewerFileItem ? state.activeViewerFileItem.fileId : (fList[0] ? fList[0].fileId : 'file_legacy'));
  const targetFileObj = fList.find(f => f.fileId === fileIdToGet);
  const fileNameToSave = targetFileObj ? targetFileObj.fileName : (item.fileName || `${item.title}.pdf`);

  const btnEl = document.getElementById(`btn-download-${docId}`);
  if (btnEl) { btnEl.innerHTML = "⏳"; btnEl.disabled = true; }

  try {
    const decoded = await fetchAttachedFileBinary(item, fileIdToGet);
    if (!decoded) { alert("Không tìm thấy dữ liệu gốc của tệp này."); return; }
    
    const bytesToDownload = currentCleanedPdfBytes || decoded.bytes;
    const blobUrl = URL.createObjectURL(new Blob([bytesToDownload], { type: decoded.mime }));
    
    if (mode === 'open') {
      window.open(blobUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } else {
      const a = document.createElement('a'); 
      a.href = blobUrl; 
      a.download = fileNameToSave;
      document.body.appendChild(a); 
      a.click(); 
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    }
  } catch (err) { 
    alert("Lỗi khi tải tệp: " + err.message); 
  } finally { 
    if (btnEl) { btnEl.innerHTML = "📥"; btnEl.disabled = false; } 
  }
};

// 3. Mở Trình đọc tài liệu
window.openOriginalAtPage = async (docId, targetPageNum = 1, targetFileId = null) => {
  const item = state.allDocuments.find(x => x.id === docId || x.docGroupId === docId); 
  if (!item) return;
  state.selectedDocIdInTree = item.id;
  renderFolderTree();
  
  state.activeViewerDoc = item;
  pdfState.activeViewerDoc = item;

  userExplicitlyClosedFloatingNote = false;
  currentCleanedPdfBytes = null;

  const searchInput1 = document.getElementById('searchInput1');
  const searchInput2 = document.getElementById('searchInput2');
  pdfState.activeKw1 = searchInput1 ? searchInput1.value.trim() : "";
  pdfState.activeKw2 = searchInput2 ? searchInput2.value.trim() : "";
  state.isRawTextMode = false;

  const pageToOpen = parseInt(targetPageNum || 1, 10);

  try {
    safeSetLocal('viewer_last_state', JSON.stringify({ docId: item.id, targetPageNum: pageToOpen, targetFileId }));
    window.location.hash = `#doc=${item.id}&page=${pageToOpen}&file=${targetFileId || ''}`;
  } catch (e) {}

  const modal = document.getElementById('originalViewerModal');
  if (modal) {
    modal.classList.remove('hidden'); 
    modal.classList.add('flex');
  }

  setupMobilePinchToZoomGesture();

  if (window.toggleLeftPageNotesPanel) {
    if (window.innerWidth < 768) {
      window.toggleLeftPageNotesPanel(false);
    } else {
      const wasCollapsed = safeGetLocal('left_notes_panel_collapsed') === 'true';
      window.toggleLeftPageNotesPanel(!wasCollapsed);
    }
  }

  const vTitle = document.getElementById('viewerTitle');
  if (vTitle) {
    vTitle.textContent = item.title;
    vTitle.title = item.title;
  }

  renderViewerAttachedFilesTabs(item, targetFileId);

  const files = item.filesList || [];
  let selectedFile = null;
  if (targetFileId) selectedFile = files.find(f => f.fileId === targetFileId);
  if (!selectedFile && files.length > 0) selectedFile = files[0];

  pdfState.activeViewerFileItem = selectedFile;
  await loadAndDisplayViewerFile(selectedFile, pageToOpen);
};

// 4. Thanh chọn tệp
export function renderViewerAttachedFilesTabs(docItem, activeFileId) {
  const bar = document.getElementById('attachedFilesBar');
  const tabsList = document.getElementById('attachedFilesTabsList');
  const files = docItem.filesList || [];

  if (!bar || !tabsList) return;
  if (files.length <= 1) {
    bar.classList.add('hidden'); 
    return;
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
  if (!state.activeViewerDoc) return;
  const files = state.activeViewerDoc.filesList || [];
  const fileObj = files.find(f => f.fileId === fileId);
  if (!fileObj) return;
  pdfState.activeViewerFileItem = fileObj;
  currentCleanedPdfBytes = null;
  renderViewerAttachedFilesTabs(state.activeViewerDoc, fileId);

  populateRawTextViewWithPageAnchors(state.activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  await loadAndDisplayViewerFile(fileObj, 1);
};

// 5. Ghi chú nổi
window.toggleFloatingNote = (show) => {
  const noteBox = document.getElementById('floatingNoteBox');
  const noteBtn = document.getElementById('floatingNoteBtn');
  if (!noteBox || !noteBtn) return;

  if (show) {
    noteBox.classList.remove('hidden');
    noteBtn.classList.add('hidden');
    userExplicitlyClosedFloatingNote = false;
    safeSetLocal('floating_note_minimized', 'false');
  } else {
    noteBox.classList.add('hidden');
    noteBtn.classList.remove('hidden');
    userExplicitlyClosedFloatingNote = true;
    safeSetLocal('floating_note_minimized', 'true');
  }
};

function syncFloatingNoteBoxForScannedDoc(targetPageNum, isFirstOpen = false) {
  const noteBox = document.getElementById('floatingNoteBox');
  const noteBtn = document.getElementById('floatingNoteBtn');
  const noteContent = document.getElementById('floatingNoteContent');
  if (!noteBox || !noteContent) return;

  const currentDoc = state.activeViewerDoc;
  if (!currentDoc) {
    noteBox.classList.add('hidden');
    if (noteBtn) noteBtn.classList.add('hidden');
    return;
  }

  const kw1 = pdfState.activeKw1 || "";
  const kw2 = pdfState.activeKw2 || "";
  const pages = currentDoc.indexedPages || [];
  let targetText = "";

  const activeFileName = state.activeViewerFileItem?.fileName || "";
  const filesCount = (currentDoc.filesList || []).length;

  const curPageObj = pages.find(p => !p.isNote && p.pageNum === targetPageNum && (filesCount <= 1 || !p.fileName || p.fileName === activeFileName))
    || pages.find(p => !p.isNote && p.pageNum === targetPageNum)
    || pages.find(p => p.isNote);

  if (curPageObj && curPageObj.rawText && curPageObj.rawText.trim()) {
    targetText = curPageObj.rawText.trim();
  }

  if (!targetText) {
    noteBox.classList.add('hidden');
    if (noteBtn) noteBtn.classList.add('hidden');
    return;
  }

  const highlightedHtml = highlightBothKeywordsInPlainText(targetText, kw1, kw2, true);
  const hasKeywordMatch = highlightedHtml.includes('<mark');

  const titleSpan = noteBox.querySelector('.border-b span');
  if (titleSpan) {
    const fileHint = activeFileName ? ` (${escapeHtml(activeFileName)})` : '';
    titleSpan.innerHTML = hasKeywordMatch 
      ? `<span>🎯 Khớp từ khóa: Trang ${targetPageNum}${fileHint}</span>` 
      : `<span>📝 Văn bản chuẩn hóa: Trang ${targetPageNum}${fileHint}</span>`;
  }

  noteContent.innerHTML = highlightedHtml;

  if (userExplicitlyClosedFloatingNote || safeGetLocal('floating_note_minimized') === 'true') {
    noteBox.classList.add('hidden');
    if (noteBtn) noteBtn.classList.remove('hidden');
  } else {
    if (isFirstOpen) {
      if (hasKeywordMatch) {
        noteBox.classList.remove('hidden');
        if (noteBtn) noteBtn.classList.add('hidden');
      } else {
        noteBox.classList.add('hidden');
        if (noteBtn) noteBtn.classList.remove('hidden');
      }
    }
  }

  setTimeout(() => {
    const firstMark = noteContent.querySelector('mark');
    if (firstMark && !noteBox.classList.contains('hidden')) {
      firstMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, 160);
}

// 6. Xoay tài liệu 90 độ
window.rotateViewerDocument = async () => {
  pdfState.activeViewerRotation = (pdfState.activeViewerRotation + 90) % 360;
  const currentFileType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();

  const rotateBtn = document.getElementById('viewerRotateBtn');
  if (rotateBtn) {
    rotateBtn.title = `Góc xoay: ${pdfState.activeViewerRotation}°`;
  }

  if (currentFileType === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    cleanupContinuousPdfObserver();
    const curPage = pdfState.activePdfPage || 1;
    await buildContinuousPdfPagesLayout(curPage, false);
    pdfState.cachedPdfSlotElements.forEach((slotEl, idx) => {
      setupDrawingInteractionsForSlot(slotEl, idx + 1);
    });
  } else {
    const otherW = document.getElementById('otherOriginalWrapper');
    if (otherW) {
      otherW.style.transform = `rotate(${pdfState.activeViewerRotation}deg)`;
      otherW.style.transformOrigin = 'center top';
    }
  }
};

// 7. Tìm kiếm trong tệp
window.toggleInDocSearchBar = (forceShow = null) => {
  const bar = document.getElementById('viewerSearchBar');
  const inp = document.getElementById('inDocSearchInput');
  if (!bar) return;

  const isHidden = bar.classList.contains('hidden');
  const shouldShow = (forceShow !== null) ? Boolean(forceShow) : isHidden;

  if (shouldShow) {
    bar.classList.remove('hidden');
    bar.classList.add('flex');
    if (inp) {
      if (!inp.value && pdfState.activeKw1) {
        inp.value = pdfState.activeKw1;
      }
      inp.focus();
      inp.select();
      window.executeInDocSearch();
    }
  } else {
    bar.classList.add('hidden');
    bar.classList.remove('flex');
  }
};

async function scrollToMatchCenter(targetPageNum, keyword) {
  const currentFileType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
  const viewerScrollEl = document.getElementById('viewerScrollContainer');
  if (!viewerScrollEl) return;

  if (currentFileType === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const slotEl = document.getElementById(`pdf-page-slot-${targetPageNum}`);
    if (slotEl) {
      slotEl.dataset.rendered = "false";
      await renderSinglePdfPageSlot(targetPageNum, false);

      const boxes = slotEl.querySelectorAll('.pdf-hl-box-kw1, .pdf-hl-box-kw2');
      if (boxes.length > 0) {
        const targetBox = boxes[0];
        const boxRect = targetBox.getBoundingClientRect();
        const containerRect = viewerScrollEl.getBoundingClientRect();
        const currentScrollTop = viewerScrollEl.scrollTop;
        const boxCenterOffset = (boxRect.top - containerRect.top) + (boxRect.height / 2);
        const desiredScrollTop = currentScrollTop + boxCenterOffset - (viewerScrollEl.clientHeight / 2);

        viewerScrollEl.style.scrollBehavior = 'auto';
        viewerScrollEl.scrollTop = Math.max(0, desiredScrollTop);
        updateActivePageIndicators(targetPageNum);
        return;
      }
    }
  } else {
    const wrapper = document.getElementById('otherOriginalWrapper') || document.getElementById('rawTextWrapper');
    if (wrapper) {
      const marks = wrapper.querySelectorAll('mark');
      if (marks.length > 0) {
        marks[0].scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
        return;
      }
    }
  }

  await window.goToPdfPage(targetPageNum);
}

window.executeInDocSearch = async () => {
  const inp = document.getElementById('inDocSearchInput');
  const countBadge = document.getElementById('inDocSearchCount');
  if (!inp || !state.activeViewerDoc) return;

  const rawTerm = inp.value.trim();
  inDocMatchingPagesList = [];
  inDocCurrentMatchIndex = -1;

  if (!rawTerm) {
    if (countBadge) countBadge.textContent = "0 vị trí";
    return;
  }

  pdfState.activeKw1 = rawTerm;
  pdfState.activeKw2 = "";

  const q = parseSearchBoxQuery(rawTerm);
  const currentFileName = state.activeViewerFileItem?.fileName || "";
  const pages = state.activeViewerDoc.indexedPages || [];

  pages.forEach(p => {
    if (currentFileName && p.fileName && p.fileName !== currentFileName) return;
    let hasMatch = false;
    for (const t of q.terms) {
      const res = findTermOccurrencesInPage(p, t);
      if (res.hits && res.hits.length > 0) {
        hasMatch = true;
        break;
      }
    }
    if (hasMatch) inDocMatchingPagesList.push(p.pageNum);
  });

  const totalMatches = inDocMatchingPagesList.length;
  if (totalMatches === 0) {
    if (countBadge) countBadge.textContent = "0 vị trí";
  } else {
    const curP = pdfState.activePdfPage || 1;
    let closestIdx = 0;
    for (let i = 0; i < inDocMatchingPagesList.length; i++) {
      if (inDocMatchingPagesList[i] >= curP) {
        closestIdx = i;
        break;
      }
    }
    inDocCurrentMatchIndex = closestIdx;
    if (countBadge) countBadge.textContent = `${inDocCurrentMatchIndex + 1}/${totalMatches} vị trí`;
    await scrollToMatchCenter(inDocMatchingPagesList[inDocCurrentMatchIndex], rawTerm);
  }
};

window.navigateInDocSearchResult = async (delta) => {
  const total = inDocMatchingPagesList.length;
  const countBadge = document.getElementById('inDocSearchCount');
  if (total === 0) return;

  inDocCurrentMatchIndex = (inDocCurrentMatchIndex + delta + total) % total;
  if (countBadge) countBadge.textContent = `${inDocCurrentMatchIndex + 1}/${total} vị trí`;
  await scrollToMatchCenter(inDocMatchingPagesList[inDocCurrentMatchIndex], pdfState.activeKw1);
};

const inDocSearchInputEl = document.getElementById('inDocSearchInput');
if (inDocSearchInputEl) {
  inDocSearchInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (inDocMatchingPagesList.length > 0) {
        window.navigateInDocSearchResult(e.shiftKey ? -1 : 1);
      } else {
        window.executeInDocSearch();
      }
    }
  });

  let inDocDebounceTimer = null;
  inDocSearchInputEl.addEventListener('input', () => {
    clearTimeout(inDocDebounceTimer);
    inDocDebounceTimer = setTimeout(() => {
      window.executeInDocSearch();
    }, 250);
  });
}

// 8. CẢM BIẾN PHÓNG TO / THU NHỎ 2 NGÓN TAY
export function setupMobilePinchToZoomGesture() {
  const container = document.getElementById('viewerScrollContainer');
  if (!container || container.dataset.pinchBound === 'true') return;
  container.dataset.pinchBound = 'true';

  container.addEventListener('touchstart', (e) => {
    if (pdfState.isDrawingMode) return;
    if (isTouchFlingLocked && e.touches.length < 2) return;

    if (e.touches && e.touches.length === 2) {
      isTouchFlingLocked = false;
      clearTimeout(pinchLockTimer);

      const t1 = e.touches[0];
      const t2 = e.touches[1];
      initialPinchDistance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      if (initialPinchDistance < 8) return;

      const isPdf = ((state.activeViewerFileItem?.fileType || 'PDF').toUpperCase() === 'PDF') && !state.isRawTextMode;
      initialScaleOnPinch = isPdf ? (pdfState.activePdfScale || 1.20) : (state.activeDocZoom || 1.0);

      const wrapper = getActiveViewerContentWrapper();
      if (!wrapper) return;

      const cRect = container.getBoundingClientRect();
      pinchTouchOriginScrollTop = container.scrollTop;
      pinchTouchOriginScrollLeft = container.scrollLeft;

      const focalClientX = (t1.clientX + t2.clientX) / 2;
      const focalClientY = (t1.clientY + t2.clientY) / 2;
      pinchFocalOffsetX = focalClientX - cRect.left;
      pinchFocalOffsetY = focalClientY - cRect.top;

      const wRect = wrapper.getBoundingClientRect();
      const originX = focalClientX - wRect.left;
      const originY = focalClientY - wRect.top;

      wrapper.style.transformOrigin = `${originX}px ${originY}px`;
      wrapper.style.willChange = 'transform';
      isPinchingNow = true;
      lastPinchRatio = 1.0;
    }
  }, { passive: true });

  container.addEventListener('touchmove', (e) => {
    if (pdfState.isDrawingMode) return;
    if (isTouchFlingLocked && e.touches.length < 2) {
      if (e.cancelable) e.preventDefault();
      return;
    }

    if (isPinchingNow && e.touches && e.touches.length === 2 && initialPinchDistance > 0) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDistance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      lastPinchRatio = currentDistance / initialPinchDistance;

      const projectedScale = initialScaleOnPinch * lastPinchRatio;
      if (projectedScale < 0.4) lastPinchRatio = 0.4 / initialScaleOnPinch;
      if (projectedScale > 3.5) lastPinchRatio = 3.5 / initialScaleOnPinch;

      const cRect = container.getBoundingClientRect();
      const focalClientX = (t1.clientX + t2.clientX) / 2;
      const focalClientY = (t1.clientY + t2.clientY) / 2;
      pinchFocalOffsetX = focalClientX - cRect.left;
      pinchFocalOffsetY = focalClientY - cRect.top;

      const wrapper = getActiveViewerContentWrapper();
      if (wrapper) {
        wrapper.style.transform = `scale3d(${lastPinchRatio}, ${lastPinchRatio}, 1)`;
      }
    }
  }, { passive: true });

  container.addEventListener('touchend', (e) => {
    if (isPinchingNow && (!e.touches || e.touches.length < 2)) {
      isPinchingNow = false;
      initialPinchDistance = 0;

      isTouchFlingLocked = true;
      clearTimeout(pinchLockTimer);
      pinchLockTimer = setTimeout(() => { isTouchFlingLocked = false; }, 300);

      const isPdf = ((state.activeViewerFileItem?.fileType || 'PDF').toUpperCase() === 'PDF') && !state.isRawTextMode;
      const wrapper = getActiveViewerContentWrapper();

      if (wrapper && lastPinchRatio > 0 && Math.abs(lastPinchRatio - 1.0) > 0.02) {
        const finalScale = Math.max(0.4, Math.min(3.5, Number((initialScaleOnPinch * lastPinchRatio).toFixed(2))));
        const actualRatio = finalScale / initialScaleOnPinch;

        const newScrollTop = (pinchTouchOriginScrollTop + pinchFocalOffsetY) * actualRatio - pinchFocalOffsetY;
        const newScrollLeft = (pinchTouchOriginScrollLeft + pinchFocalOffsetX) * actualRatio - pinchFocalOffsetX;

        pdfState.isProgrammaticScrolling = true;
        container.style.scrollBehavior = 'auto';

        if (isPdf && pdfState.activePdfInstance) {
          pdfState.activePdfScale = finalScale;
          applyLivePdfSlotsScale(finalScale);
          container.scrollTop = Math.max(0, newScrollTop);
          container.scrollLeft = Math.max(0, newScrollLeft);
          wrapper.style.transform = '';
          wrapper.style.willChange = '';

          setTimeout(() => {
            pdfState.isProgrammaticScrolling = false;
            scheduleSharpPdfReRenderAtCurrentScale();
          }, 300);
        } else {
          state.activeDocZoom = finalScale;
          applyNonPdfZoomAndRotation();
          wrapper.style.transform = '';
          wrapper.style.willChange = '';

          requestAnimationFrame(() => {
            container.scrollTop = Math.max(0, newScrollTop);
            container.scrollLeft = Math.max(0, newScrollLeft);
            setTimeout(() => { pdfState.isProgrammaticScrolling = false; }, 180);
          });
        }
      } else if (wrapper) {
        wrapper.style.transform = '';
        wrapper.style.willChange = '';
      }
      lastPinchRatio = 1.0;
    }
  }, { passive: true });
}

// ============================================================================
// 9. NHẢY TỚI TRANG & CĂN CHÍNH XÁC VÀO TÂM HIGHLIGHT (50% TẦM MẮT)
// ============================================================================
window.goToPdfPageWithOffset = async (val, scrollRatio = 0.42) => {
  const p = parseInt(val, 10);
  if (isNaN(p)) return;
  pdfState.activePdfPage = p;

  if (pdfState.onPageChangeCallback) {
    pdfState.onPageChangeCallback(p);
  }

  try {
    if (state.activeViewerDoc) {
      safeSetLocal('viewer_last_state', JSON.stringify({ docId: state.activeViewerDoc.id, targetPageNum: p, targetFileId: state.activeViewerFileItem?.fileId }));
      window.location.hash = `#doc=${state.activeViewerDoc.id}&page=${p}&file=${state.activeViewerFileItem?.fileId || ''}`;
    }
  } catch (e) {}

  const currentFileType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
  const viewerScrollEl = document.getElementById('viewerScrollContainer');

  if (currentFileType === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const clamped = Math.max(1, Math.min(p, pdfState.activePdfInstance.numPages));
    const slotEl = document.getElementById(`pdf-page-slot-${clamped}`);
    if (slotEl && viewerScrollEl) {
      pdfState.isProgrammaticScrolling = true;
      viewerScrollEl.style.scrollBehavior = 'auto';

      // 1. Vẽ trang đích và yêu cầu tự động căn giữa vào highlight
      await renderSinglePdfPageSlot(clamped, true);

      // 2. Tìm ô Highlight trên trang và đưa thẳng vào 50% giữa màn hình
      const targetBox = slotEl.querySelector('[data-best-cluster="1"]') || 
                        slotEl.querySelector('.pdf-hl-box-kw1, .pdf-hl-box-kw2');
      if (targetBox) {
        const boxRect = targetBox.getBoundingClientRect();
        const containerRect = viewerScrollEl.getBoundingClientRect();
        const boxCenterInContainer = (boxRect.top - containerRect.top) + (boxRect.height / 2);
        const desiredScrollTop = viewerScrollEl.scrollTop + boxCenterInContainer - Math.round(viewerScrollEl.clientHeight / 2);
        viewerScrollEl.scrollTop = Math.max(0, desiredScrollTop);
      } else {
        const targetTop = slotEl.offsetTop + (slotEl.offsetHeight * scrollRatio) - Math.round(viewerScrollEl.clientHeight / 2);
        viewerScrollEl.scrollTop = Math.max(0, targetTop);
      }

      setTimeout(() => { 
        pdfState.isProgrammaticScrolling = false; 
        updateActivePageIndicators(clamped);
      }, 150);
    }
  } else {
    scrollToRawPageAnchor(p);
  }
};

// 10. LƯU BẢN SẠCH WATERMARK
window.saveCleanPdfPermanentlyToCloud = async () => {
  if (!isAdmin() || !state.activeViewerDoc || !currentCleanedPdfBytes) return;
  const curDoc = state.activeViewerDoc;
  const curFile = state.activeViewerFileItem;
  const fileId = curFile ? curFile.fileId : 'file_legacy';
  const gId = curDoc.docGroupId || curDoc.id;
  const fileChunkKey = `${gId}_${fileId}`;

  const btn = document.getElementById('viewerSaveCleanPdfBtn');
  const origHtml = btn ? btn.innerHTML : "";
  if (btn) { btn.innerHTML = "⏳ Đang ghi đè..."; btn.disabled = true; }

  try {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < currentCleanedPdfBytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, currentCleanedPdfBytes.subarray(i, i + chunkSize));
    }
    const cleanBase64 = `data:application/pdf;base64,${window.btoa(binary)}`;

    const rawChunks = [];
    for (let i = 0; i < cleanBase64.length; i += MAX_BASE64_CHARS) {
      rawChunks.push(cleanBase64.substring(i, i + MAX_BASE64_CHARS));
    }
    const totalChunks = rawChunks.length;

    const snap = await getDocs(query(fileChunksColRef, where("fileChunkKey", "==", fileChunkKey)));
    for (const chunkDoc of snap.docs) {
      await deleteDoc(doc(db, "tai_lieu_file_chunks", chunkDoc.id));
    }

    for (let cIdx = 0; cIdx < rawChunks.length; cIdx++) {
      await addDoc(fileChunksColRef, {
        docGroupId: gId, fileId, fileChunkKey, chunkIndex: cIdx, totalChunks,
        fileName: curFile?.fileName || curDoc.fileName || "Tài liệu sạch",
        fileType: "PDF", fileSize: currentCleanedPdfBytes.byteLength, data: rawChunks[cIdx]
      });
    }

    binaryCache.set(fileChunkKey, { bytes: currentCleanedPdfBytes, mime: "application/pdf" });
    saveBinaryToLocalDb(fileChunkKey, currentCleanedPdfBytes, "application/pdf");

    if (btn) {
      btn.innerHTML = "✅ Đã lưu sạch vĩnh viễn!";
      setTimeout(() => btn.classList.add('hidden'), 2500);
    }
    alert(`✅ Thành công! Tệp "${curFile?.fileName || curDoc.title}" đã được xóa sạch watermark và lưu đè vĩnh viễn lên đám mây!`);
  } catch (err) {
    alert("Lỗi khi lưu tệp sạch lên đám mây: " + err.message);
    if (btn) { btn.innerHTML = origHtml; btn.disabled = false; }
  }
};

// 11. HIỂN THỊ VĂN BẢN RIÊNG CHO TỪNG TỆP
export function populateRawTextViewWithPageAnchors(item, kw1, kw2) {
  const rawTextWrapper = document.getElementById('rawTextWrapper');
  if (!rawTextWrapper || !item) return;

  const activeFile = state.activeViewerFileItem;
  const activeFileName = activeFile ? activeFile.fileName : "";
  const allFiles = item.filesList || [];
  const hasMultipleFiles = allFiles.length > 1;

  const allIndexedPages = item.indexedPages || [];
  let fileSpecificPages = [];

  if (hasMultipleFiles && activeFileName) {
    fileSpecificPages = allIndexedPages.filter(p => !p.isNote && p.fileName && p.fileName === activeFileName);
    
    if (fileSpecificPages.length === 0) {
      const fIdx = allFiles.findIndex(f => f.fileName === activeFileName);
      if (fIdx === 0) {
        fileSpecificPages = allIndexedPages.filter(p => !p.isNote && (!p.fileName || p.fileName === activeFileName));
      }
    }
  } else {
    fileSpecificPages = allIndexedPages.filter(p => !p.isNote);
  }

  if (fileSpecificPages.length === 0) {
    const fileNameDisplay = activeFileName || "tệp này";
    rawTextWrapper.innerHTML = `
      <div class="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-3 max-w-lg mx-auto my-10 shadow-sm">
        <div class="text-2xl">📄</div>
        <h4 class="font-bold text-sm text-slate-800">Chưa có văn bản tra cứu riêng cho "${escapeHtml(fileNameDisplay)}"</h4>
        <p class="text-xs text-slate-500 leading-relaxed">
          Tệp gốc vẫn xem được bình thường ở nút <strong>"Trang Gốc"</strong>.
        </p>
      </div>`;
    return;
  }

  let fullHtml = `
    <div class="bg-slate-100/80 border border-slate-200 rounded-lg px-3.5 py-2 mb-6 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="text-xs font-bold text-[#A51C30]">📄 Đang xem văn bản của tệp:</span>
        <span class="font-extrabold text-xs text-slate-800 truncate">${escapeHtml(activeFileName || item.title)}</span>
      </div>
      <span class="text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-full shrink-0">
        Tổng cộng ${fileSpecificPages.length} trang
      </span>
    </div>`;

  fileSpecificPages.forEach((p, idx) => {
    const pageNumDisplay = p.pageNum || (idx + 1);
    const tagLabel = p.sheetName ? `Sheet: ${p.sheetName}` : `Trang ${pageNumDisplay}`;

    fullHtml += `
      <div id="raw-page-${pageNumDisplay}" class="mb-8 pb-6 border-b border-slate-200 last:border-b-0 space-y-2.5">
        <div class="bg-slate-800 text-amber-300 font-bold px-3 py-1 rounded-md inline-block text-xs shadow-sm">
          ${escapeHtml(tagLabel)}
        </div>
        <div class="text-slate-800 leading-relaxed font-sans text-xs sm:text-sm whitespace-pre-wrap">
          ${highlightBothKeywordsInPlainText(p.rawText, kw1, kw2, true)}
        </div>
      </div>`;
  });

  rawTextWrapper.innerHTML = fullHtml;
}

export function scrollToRawPageAnchor(pageNum) {
  setTimeout(() => {
    const viewerScrollEl = document.getElementById('viewerScrollContainer');
    if (viewerScrollEl) viewerScrollEl.style.scrollBehavior = 'auto';
    const wrapper = document.getElementById('rawTextWrapper');
    const pageDiv = document.getElementById(`raw-page-${pageNum}`);
    if (pageDiv) { 
      const m = pageDiv.querySelector('mark'); 
      if (m) m.scrollIntoView({ behavior: 'auto', block: 'center' }); 
      else pageDiv.scrollIntoView({ behavior: 'auto', block: 'start' }); 
    } else if (wrapper) { 
      const m = wrapper.querySelector('mark'); 
      if (m) m.scrollIntoView({ behavior: 'auto', block: 'center' }); 
    }
  }, 60);
}

// 12. DỰNG NỘI DUNG TÀI LIỆU SIÊU TỐC
export async function loadAndDisplayViewerFile(fileObj, targetPageNum = 1) {
  activeViewerLoadSessionId++;
  const thisSessionId = activeViewerLoadSessionId;

  cleanupContinuousPdfObserver();
  revokeViewerBlobUrls();

  state.activeViewerFileItem = fileObj;
  pdfState.activeViewerFileItem = fileObj;
  pdfState.activePdfPage = targetPageNum || 1;
  state.activeDocZoom = 1.0;
  state.isRawTextMode = false;
  currentCleanedPdfBytes = null;

  setupMobilePinchToZoomGesture();

  if (window.renderLeftPageNotesSidebar) window.renderLeftPageNotesSidebar();
  if (window.updateLeftSidebarCurrentPageIndicator) window.updateLeftSidebarCurrentPageIndicator(targetPageNum || 1);

  const pdfControls = document.getElementById('pdfControls');
  const matchedPagesBar = document.getElementById('matchedPagesBar');
  const viewerLoading = document.getElementById('viewerLoading');
  const viewerLoadingText = document.getElementById('viewerLoadingText');
  const pdfCanvasWrapper = document.getElementById('pdfCanvasWrapper');
  const otherOriginalWrapper = document.getElementById('otherOriginalWrapper');
  const rawTextWrapper = document.getElementById('rawTextWrapper');
  const switchModeBtn = document.getElementById('switchModeBtn');
  const activeFileMetaBadge = document.getElementById('activeFileMetaBadge');

  if (otherOriginalWrapper) { 
    otherOriginalWrapper.style.transform = `rotate(${pdfState.activeViewerRotation || 0}deg)`; 
    otherOriginalWrapper.style.zoom = 1; 
  }
  if (rawTextWrapper) rawTextWrapper.style.zoom = 1;
  const currentFileType = fileObj ? (fileObj.fileType || 'TEXT').toUpperCase() : 'TEXT';

  const vBadge = document.getElementById('viewerBadge');
  if (vBadge) vBadge.textContent = `${currentFileType} GỐC`;
  if (switchModeBtn) switchModeBtn.textContent = "Văn bản";

  const vDownloadBtn = document.getElementById('viewerDownloadBtn');
  if (vDownloadBtn && state.activeViewerDoc) {
    vDownloadBtn.onclick = () => window.downloadOrOpenFile(state.activeViewerDoc.id, 'download', fileObj?.fileId);
  }

  if (activeFileMetaBadge) {
    activeFileMetaBadge.textContent = fileObj ? `${fileObj.fileName} (${(fileObj.fileSize / 1024).toFixed(0)} KB)` : "Văn bản trực tiếp";
  }

  syncFloatingNoteBoxForScannedDoc(targetPageNum, true);

  if (pdfControls) {
    if (window.innerWidth >= 768) {
      pdfControls.classList.remove('hidden');
      pdfControls.classList.add('flex');
    } else {
      pdfControls.classList.add('hidden');
      pdfControls.classList.remove('flex');
    }
  }

  if (matchedPagesBar) matchedPagesBar.classList.add('hidden'); 
  if (pdfCanvasWrapper) { pdfCanvasWrapper.classList.add('hidden'); pdfCanvasWrapper.classList.remove('flex'); }
  if (otherOriginalWrapper) otherOriginalWrapper.classList.add('hidden'); 
  if (rawTextWrapper) rawTextWrapper.classList.add('hidden'); 
  if (viewerLoading) viewerLoading.classList.remove('hidden');

  populateRawTextViewWithPageAnchors(state.activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  renderViewerMatchedPageChips(state.activeViewerDoc, targetPageNum);

  try {
    if (!fileObj || currentFileType === 'TEXT') {
      if (viewerLoading) viewerLoading.classList.add('hidden'); 
      if (rawTextWrapper) rawTextWrapper.classList.remove('hidden');
      state.isRawTextMode = true; 
      if (switchModeBtn) switchModeBtn.textContent = "Trang Gốc"; 
      scrollToRawPageAnchor(targetPageNum);
      return;
    }

    const decoded = await fetchAttachedFileBinary(state.activeViewerDoc, fileObj.fileId, (msg) => { 
      if (thisSessionId === activeViewerLoadSessionId && viewerLoadingText) {
        viewerLoadingText.textContent = msg; 
      }
    });

    if (thisSessionId !== activeViewerLoadSessionId) return;

    if (!decoded || !decoded.bytes || decoded.bytes.byteLength < 50) {
      if (viewerLoading) viewerLoading.classList.add('hidden'); 
      if (rawTextWrapper) rawTextWrapper.classList.remove('hidden');
      state.isRawTextMode = true; 
      if (switchModeBtn) switchModeBtn.textContent = "Trang Gốc"; 
      scrollToRawPageAnchor(targetPageNum);
      return;
    }

    if (currentFileType === 'PDF') {
      let pdfBytesToRender = decoded.bytes;

      if (thisSessionId !== activeViewerLoadSessionId) return;
      if (viewerLoadingText) viewerLoadingText.textContent = `Đang mở trang PDF ${targetPageNum}...`;

      const loadingTask = window.pdfjsLib.getDocument({
        data: pdfBytesToRender.slice(0),
        cMapUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/cmaps/',
        cMapPacked: true
      });

      const loadedPdf = await loadingTask.promise;
      if (thisSessionId !== activeViewerLoadSessionId) return;

      pdfState.activePdfInstance = loadedPdf;
      pdfState.activePdfScale = await computeOptimalInitialPdfScale(pdfState.activePdfInstance, pdfState.activeViewerRotation || 0);

      if (viewerLoading) viewerLoading.classList.add('hidden'); 
      if (pdfCanvasWrapper) {
        pdfCanvasWrapper.classList.remove('hidden'); 
        pdfCanvasWrapper.classList.add('flex');
      }

      await buildContinuousPdfPagesLayout(targetPageNum || 1, true);
      pdfState.cachedPdfSlotElements.forEach((slotEl, idx) => {
        setupDrawingInteractionsForSlot(slotEl, idx + 1);
      });
    } else if (currentFileType === 'DOCX') {
      if (viewerLoadingText) viewerLoadingText.textContent = "Đang dựng tài liệu Word...";
      if (otherOriginalWrapper && window.mammoth) {
        otherOriginalWrapper.innerHTML = (await window.mammoth.convertToHtml({ arrayBuffer: decoded.bytes.buffer.slice(0) })).value;
        highlightDomElementNodes(otherOriginalWrapper, pdfState.activeKw1, pdfState.activeKw2);
        if (viewerLoading) viewerLoading.classList.add('hidden'); 
        otherOriginalWrapper.classList.remove('hidden');
        setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' }); }, 120);
      }
    } else if (['XLSX', 'XLS', 'CSV'].includes(currentFileType)) {
      if (viewerLoadingText) viewerLoadingText.textContent = "Đang dựng bảng tính Excel...";
      if (window.XLSX && otherOriginalWrapper) {
        const workbook = window.XLSX.read(decoded.bytes, { type: 'array' });
        let html = "";
        workbook.SheetNames.forEach(sName => {
          html += `<div class="mb-8"><h4 class="font-bold text-xs sm:text-sm bg-slate-800 text-white px-3.5 py-2 rounded-t">Sheet: ${escapeHtml(sName)}</h4>${window.XLSX.utils.sheet_to_html(workbook.Sheets[sName])}</div>`;
        });
        otherOriginalWrapper.innerHTML = html;
        highlightDomElementNodes(otherOriginalWrapper, pdfState.activeKw1, pdfState.activeKw2);
        if (viewerLoading) viewerLoading.classList.add('hidden'); 
        otherOriginalWrapper.classList.remove('hidden');
        setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' }); }, 120);
      }
    } else if (['PNG', 'JPG', 'JPEG', 'WEBP'].includes(currentFileType)) {
      const imgUrl = URL.createObjectURL(new Blob([decoded.bytes], { type: decoded.mime }));
      state.activeViewerBlobUrls.push(imgUrl);
      if (otherOriginalWrapper) {
        otherOriginalWrapper.innerHTML = `<div class="text-center"><img src="${imgUrl}" class="max-w-full h-auto mx-auto rounded shadow" /></div>`;
        if (viewerLoading) viewerLoading.classList.add('hidden'); 
        otherOriginalWrapper.classList.remove('hidden');
      }
    } else {
      if (viewerLoading) viewerLoading.classList.add('hidden'); 
      if (rawTextWrapper) rawTextWrapper.classList.remove('hidden');
      state.isRawTextMode = true; 
      scrollToRawPageAnchor(targetPageNum);
    }
  } catch (err) {
    console.error("Lỗi khi mở bản gốc:", err);
    if (viewerLoading) viewerLoading.classList.add('hidden'); 
    if (rawTextWrapper) rawTextWrapper.classList.remove('hidden');
    state.isRawTextMode = true; 
    scrollToRawPageAnchor(targetPageNum);
  } finally {
    if (thisSessionId === activeViewerLoadSessionId && viewerLoading && !viewerLoading.classList.contains('hidden') && pdfState.activePdfInstance) {
      viewerLoading.classList.add('hidden');
    }
  }
}

// 13. Đồng bộ trang đang xem
pdfState.onPageChangeCallback = (newPageNum) => {
  document.querySelectorAll('.page-chip-btn').forEach(btn => {
    const isCurrent = parseInt(btn.dataset.page, 10) === newPageNum && (!btn.dataset.filename || btn.dataset.filename === state.activeViewerFileItem?.fileName);
    const isDistant = btn.dataset.distant === "1";
    btn.className = isCurrent 
      ? "page-chip-btn bg-amber-400 text-slate-950 font-extrabold px-2.5 py-0.5 rounded text-[11px] sm:text-xs shadow shrink-0 cursor-pointer" 
      : `page-chip-btn ${isDistant ? 'bg-slate-900 text-slate-400 border-slate-800' : 'bg-slate-800 text-slate-200 border-slate-700'} hover:bg-slate-700 border px-2.5 py-0.5 rounded text-[11px] sm:text-xs shrink-0 cursor-pointer`;
  });

  const slotEl = document.getElementById(`pdf-page-slot-${newPageNum}`);
  const countBadge = document.getElementById('pageHighlightCountBadge');
  if (countBadge) {
    if (pdfState.activeKw1 || pdfState.activeKw2) {
      countBadge.classList.remove('hidden');
      const hlCount = slotEl && slotEl.dataset.hlCount !== undefined ? parseInt(slotEl.dataset.hlCount, 10) : null;
      countBadge.textContent = hlCount !== null && hlCount > 0 ? `Trang ${newPageNum}: ${hlCount} vị trí` : `Trang ${newPageNum}`;
    } else {
      countBadge.classList.add('hidden');
    }
  }

  if (window.updateLeftSidebarCurrentPageIndicator) {
    window.updateLeftSidebarCurrentPageIndicator(newPageNum);
  }

  syncFloatingNoteBoxForScannedDoc(newPageNum, false);
};

export function renderViewerMatchedPageChips(item, activePage) {
  const bar = document.getElementById('matchedPagesBar'), list = document.getElementById('matchedPagesList');
  if (!bar || !list) return;
  state.activeRankedMatchedPages = [];
  const q1 = parseSearchBoxQuery(pdfState.activeKw1), q2 = parseSearchBoxQuery(pdfState.activeKw2);
  if (q1.terms.length === 0 && q2.terms.length === 0) { bar.classList.add('hidden'); return; }

  const matchMeta = state.currentSearchMatchedDocsMap.get(item.id);
  if (matchMeta && Array.isArray(matchMeta.rankedPages) && matchMeta.rankedPages.length > 0) {
    state.activeRankedMatchedPages = matchMeta.rankedPages;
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
            isCloseMatch: cl.gapWords <= STRICT_PROXIMITY_WORDS || allTerms.length <= 1, gapWords: cl.gapWords
          });
        }
      }
    });
    scored.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
    state.activeRankedMatchedPages = scored;
  }

  if (state.activeRankedMatchedPages.length === 0) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');

  const hasMultipleFiles = (item.filesList || []).length > 1;

  list.innerHTML = state.activeRankedMatchedPages.map((rp, idx) => {
    const isCurrent = rp.pageNum === activePage && (!rp.pageObj?.fileName || rp.pageObj.fileName === state.activeViewerFileItem?.fileName);
    const isBest = idx === 0, isDistant = !rp.isCloseMatch;
    const cls = isCurrent 
      ? 'bg-amber-400 text-slate-950 font-extrabold shadow' 
      : (isDistant ? 'bg-slate-900 text-slate-400 border border-slate-800 hover:bg-slate-800' : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700');
    
    let chipLabel = `Trang ${rp.pageNum}`;
    if (rp.pageObj?.sheetName) {
      chipLabel = `Sheet: ${rp.pageObj.sheetName}`;
    } else if (rp.pageObj?.isNote) {
      chipLabel = `Ghi chú`;
    }
    if (hasMultipleFiles && rp.pageObj?.fileName) {
      chipLabel = `${rp.pageObj.fileName} • ${chipLabel}`;
    }

    const matchingFileObj = (item.filesList || []).find(f => f.fileName === rp.pageObj?.fileName);
    const targetFileIdParam = matchingFileObj ? matchingFileObj.fileId : '';

    return `<button type="button" data-page="${rp.pageNum}" data-filename="${escapeHtml(rp.pageObj?.fileName || '')}" data-distant="${isDistant ? '1' : '0'}" onclick="window.goToMatchedPosition(${rp.pageNum}, '${targetFileIdParam}')" class="page-chip-btn ${cls} px-2.5 py-0.5 rounded text-[11px] sm:text-xs transition shrink-0 cursor-pointer">${isBest ? '★ ' : ''}${escapeHtml(chipLabel)}</button>`;
  }).join('');
}

// ============================================================================
// BẤM VÀO BẤT KỲ CHIP TRANG NÀO -> TỰ ĐỘNG CĂN GIỮA Ô HIGHLIGHT VÀO ĐÚNG 50% MÀN HÌNH
// ============================================================================
window.goToMatchedPosition = async (pageNum, targetFileId) => {
  if (targetFileId && state.activeViewerFileItem?.fileId !== targetFileId) {
    await window.switchViewerAttachedFile(targetFileId);
  }
  // Tự động căn tâm Highlight vào đúng tầm mắt (không cuộn lên đầu trang)
  await window.goToPdfPageWithOffset(pageNum, 0.42);
};

// 14. Chuyển trang PDF
window.goToPdfPage = async (val) => {
  await window.goToPdfPageWithOffset(val, 0.42);
};

const viewerScrollContainerEl = document.getElementById('viewerScrollContainer');
if (viewerScrollContainerEl) {
  let scrollTrackTimer = null;
  viewerScrollContainerEl.addEventListener('scroll', () => {
    if (pdfState.isProgrammaticScrolling || state.isRawTextMode || !pdfState.activePdfInstance) return;
    clearTimeout(scrollTrackTimer);
    scrollTrackTimer = setTimeout(() => {
      const slots = pdfState.cachedPdfSlotElements;
      if (!slots || slots.length === 0) return;
      const midY = viewerScrollContainerEl.scrollTop + viewerScrollContainerEl.clientHeight * 0.35;
      let bestPage = pdfState.activePdfPage;
      for (let i = 0; i < slots.length; i++) {
        const st = slots[i].offsetTop;
        const sb = st + slots[i].offsetHeight;
        if (midY >= st && midY <= sb) {
          bestPage = i + 1;
          break;
        }
      }
      if (bestPage !== pdfState.activePdfPage) {
        updateActivePageIndicators(bestPage);
      }
    }, 90);
  }, { passive: true });
}

// 15. Đóng Viewer
window.closeViewerModal = async () => {
  if (window.saveCurrentDrawingsToCloud) {
    try {
      await window.saveCurrentDrawingsToCloud(true);
    } catch (e) {}
  }

  cleanupContinuousPdfObserver();
  revokeViewerBlobUrls();
  const m = document.getElementById('originalViewerModal');
  if (m) {
    m.classList.add('hidden'); 
    m.classList.remove('flex');
  }

  const noteBox = document.getElementById('floatingNoteBox');
  const noteBtn = document.getElementById('floatingNoteBtn');
  if (noteBox) noteBox.classList.add('hidden');
  if (noteBtn) noteBtn.classList.add('hidden');

  if (window.toggleInDocSearchBar) window.toggleInDocSearchBar(false);
  if (window.closeSelectionToolbar) window.closeSelectionToolbar();
  if (window.toggleDrawingMode) window.toggleDrawingMode(false);

  try {
    safeSetLocal('viewer_last_state', '');
    history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch (e) {}
};

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const modal = document.getElementById('originalViewerModal');
    if (modal && !modal.classList.contains('hidden')) {
      window.closeViewerModal();
    }
  }
});

function applyNonPdfZoomAndRotation() {
  const ow = document.getElementById('otherOriginalWrapper');
  const rw = document.getElementById('rawTextWrapper');
  const zoom = state.activeDocZoom || 1.0;

  if (ow) {
    ow.style.zoom = zoom;
  }
  if (rw) {
    rw.style.zoom = zoom;
  }
  const zoomLbl = document.getElementById('pdfZoomLabel');
  if (zoomLbl) zoomLbl.textContent = `${Math.round(zoom * 100)}%`;
}

// 16. KHÓA NEO TÂM KHI ZOOM: GIỮ ĐÚNG TRANG & CĂN GIỮA HIGHLIGHT
window.zoomPdf = async (delta) => {
  if ((state.activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const oldScale = pdfState.activePdfScale;
    const newScale = Math.max(0.35, Math.min(3.5, Number((oldScale + delta).toFixed(2))));
    if (newScale === oldScale) return;

    const curPage = pdfState.activePdfPage || 1;
    const slotEl = document.getElementById(`pdf-page-slot-${curPage}`);
    const container = document.getElementById('viewerScrollContainer');

    let currentRatioInPage = 0.42;
    let bestBox = null;

    if (slotEl && container) {
      bestBox = slotEl.querySelector('[data-best-cluster="1"]') || slotEl.querySelector('.pdf-hl-box-kw1, .pdf-hl-box-kw2');
      if (slotEl.offsetHeight > 0) {
        const relY = (container.scrollTop + container.clientHeight * 0.42) - slotEl.offsetTop;
        currentRatioInPage = Math.max(0, Math.min(1, relY / slotEl.offsetHeight));
      }
    }

    pdfState.activePdfScale = newScale;
    applyLivePdfSlotsScale(newScale);

    if (slotEl && container) {
      pdfState.isProgrammaticScrolling = true;
      container.style.scrollBehavior = 'auto';

      if (bestBox) {
        const prevRenderedScale = parseFloat(slotEl.dataset.renderedScale) || oldScale;
        const scaleRatio = newScale / prevRenderedScale;
        const boxTopInSlot = parseFloat(bestBox.style.top || "0") * scaleRatio;
        const boxHeightInSlot = parseFloat(bestBox.style.height || "20") * scaleRatio;
        const desiredScrollTop = slotEl.offsetTop + boxTopInSlot + (boxHeightInSlot / 2) - Math.round(container.clientHeight / 2);
        container.scrollTop = Math.max(0, desiredScrollTop);
      } else {
        const desiredScrollTop = slotEl.offsetTop + (slotEl.offsetHeight * currentRatioInPage) - Math.round(container.clientHeight / 2);
        container.scrollTop = Math.max(0, desiredScrollTop);
      }

      setTimeout(() => {
        pdfState.isProgrammaticScrolling = false;
        updateActivePageIndicators(curPage);
      }, 150);
    }

    scheduleSharpPdfReRenderAtCurrentScale();
  } else {
    state.activeDocZoom = Math.max(0.4, Math.min(3.5, Number((state.activeDocZoom + delta).toFixed(2))));
    applyNonPdfZoomAndRotation();
  }
};

window.resetViewerZoom = async () => {
  if ((state.activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const curPage = pdfState.activePdfPage || 1;
    const slotEl = document.getElementById(`pdf-page-slot-${curPage}`);
    const container = document.getElementById('viewerScrollContainer');
    const bestBox = slotEl ? (slotEl.querySelector('[data-best-cluster="1"]') || slotEl.querySelector('.pdf-hl-box-kw1, .pdf-hl-box-kw2')) : null;

    pdfState.activePdfScale = await computeOptimalInitialPdfScale(pdfState.activePdfInstance, pdfState.activeViewerRotation || 0);
    applyLivePdfSlotsScale(pdfState.activePdfScale);

    if (slotEl && container) {
      pdfState.isProgrammaticScrolling = true;
      container.style.scrollBehavior = 'auto';

      if (bestBox) {
        const prevRenderedScale = parseFloat(slotEl.dataset.renderedScale) || 1.20;
        const scaleRatio = pdfState.activePdfScale / prevRenderedScale;
        const boxTopInSlot = parseFloat(bestBox.style.top || "0") * scaleRatio;
        const boxHeightInSlot = parseFloat(bestBox.style.height || "20") * scaleRatio;
        const desiredScrollTop = slotEl.offsetTop + boxTopInSlot + (boxHeightInSlot / 2) - Math.round(container.clientHeight / 2);
        container.scrollTop = Math.max(0, desiredScrollTop);
      } else {
        container.scrollTop = Math.max(0, slotEl.offsetTop - 16);
      }

      setTimeout(() => {
        pdfState.isProgrammaticScrolling = false;
        updateActivePageIndicators(curPage);
      }, 150);
    }

    scheduleSharpPdfReRenderAtCurrentScale();
  } else {
    state.activeDocZoom = 1.0;
    applyNonPdfZoomAndRotation();
  }
};

window.toggleViewerMode = () => {
  if (!isAdmin()) return;
  const pdfW = document.getElementById('pdfCanvasWrapper'), otherW = document.getElementById('otherOriginalWrapper'), rawW = document.getElementById('rawTextWrapper'), btn = document.getElementById('switchModeBtn');
  state.isRawTextMode = !state.isRawTextMode;
  const zoomLbl = document.getElementById('pdfZoomLabel');

  if (state.isRawTextMode) {
    if (pdfW) { pdfW.classList.add('hidden'); pdfW.classList.remove('flex'); }
    if (otherW) otherW.classList.add('hidden'); 
    if (rawW) rawW.classList.remove('hidden');
    if (btn) btn.textContent = "Trang Gốc";
    if (zoomLbl) zoomLbl.textContent = `${Math.round(state.activeDocZoom * 100)}%`;
    scrollToRawPageAnchor(pdfState.activePdfPage);
  } else {
    if (rawW) rawW.classList.add('hidden');
    if ((state.activeViewerFileItem?.fileType || '').toUpperCase() === 'PDF' && pdfState.activePdfInstance) {
      if (pdfW) { pdfW.classList.remove('hidden'); pdfW.classList.add('flex'); }
      if (zoomLbl) zoomLbl.textContent = `${Math.round(pdfState.activePdfScale * 100)}%`;
      const curSlot = document.getElementById(`pdf-page-slot-${pdfState.activePdfPage}`);
      const viewerScrollEl = document.getElementById('viewerScrollContainer');
      if (curSlot && viewerScrollEl) {
        viewerScrollEl.style.scrollBehavior = 'auto';
        viewerScrollEl.scrollTop = Math.max(0, curSlot.offsetTop - 16);
      }
    } else {
      if (otherW) otherW.classList.remove('hidden');
      if (zoomLbl) zoomLbl.textContent = `${Math.round(state.activeDocZoom * 100)}%`;
    }
    if (btn) btn.textContent = "Văn bản";
  }
};
