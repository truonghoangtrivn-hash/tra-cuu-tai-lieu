// ========================================================
// FILE: js/viewer.js
// NÂNG CẤP TOÀN DIỆN ĐA ĐỊNH DẠNG: PDF, POWERPOINT (.PPTX), WORD, EXCEL, ẢNH, TEXT
// - Khoanh hộp đánh dấu, Ghi chú nhảy đúng tọa độ dòng, Tìm trong tệp (▲ ▼), Zoom & Xoay đồng bộ
// - Giữ nguyên: Zoom 2 ngón tay ghim tọa độ, Nút Ẩn/Hiện Watermark, Rút gọn tên tệp thông minh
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
  updateActivePageIndicators, removeWatermarkFromPdfBytes,
  getCombinedHighlightBoundsInSlot 
} from "./pdf-engine.js";

import { 
  setupDrawingInteractionsForSlot, syncDrawingCanvasSizeAndRedraw, redrawAllVisibleDrawings 
} from "./drawing.js";

import { parsePptxBuffer, renderPptxSlidesToWrapper } from "./pptx-engine.js";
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

// Hệ tọa độ ghim trực tiếp vào đúng Trang/Slide dưới 2 ngón tay (chống nhảy trang tuyệt đối)
let pinchAnchorSlot = null;
let pinchAnchorRelX = 0.5;
let pinchAnchorRelY = 0.5;
let pinchStartFocalClientX = 0;
let pinchStartFocalClientY = 0;
let pinchCurrentFocalClientX = 0;
let pinchCurrentFocalClientY = 0;

let currentCleanedPdfBytes = null;
let currentLoadedTxtContent = "";
let currentNonPdfBaseHtml = "";
let activeParsedPptx = null;
let activeExcelSheetNames = [];

function getActiveViewerContentWrapper() {
  const fType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
  const usesPageSlotsWrapper = (fType === 'PDF' || fType === 'PPTX' || fType === 'PPT') && !state.isRawTextMode;
  if (usesPageSlotsWrapper) return document.getElementById('pdfCanvasWrapper');
  if (state.isRawTextMode) return document.getElementById('rawTextWrapper');
  const otherW = document.getElementById('otherOriginalWrapper');
  if (otherW && !otherW.classList.contains('hidden')) return otherW;
  return document.getElementById('rawTextWrapper') || otherW;
}

// Cung cấp thông tin cấu trúc tệp đang mở cho chức năng "✂️ Tạo bản trích" đa định dạng
window.getActiveViewerFormatMeta = () => {
  const fType = (state.activeViewerFileItem?.fileType || 'TEXT').toUpperCase();
  return {
    fileType: fType,
    activePage: parseInt(pdfState.activePdfPage || 1, 10),
    totalPdfPages: pdfState.activePdfInstance?.numPages || 1,
    totalPptxSlides: activeParsedPptx?.totalSlides || 0,
    pptxSlides: activeParsedPptx?.slides || [],
    excelSheetNames: activeExcelSheetNames || [],
    currentTxtContent: currentLoadedTxtContent || ""
  };
};

function findPdfSlotAtClientY(focalClientY) {
  const slots = pdfState.cachedPdfSlotElements || [];
  if (slots.length === 0) return null;
  let bestSlot = null;
  let bestDist = Infinity;
  for (let i = 0; i < slots.length; i++) {
    const r = slots[i].getBoundingClientRect();
    if (focalClientY >= r.top && focalClientY <= r.bottom) {
      return slots[i];
    }
    const dist = focalClientY < r.top ? (r.top - focalClientY) : (focalClientY - r.bottom);
    if (dist < bestDist) {
      bestDist = dist;
      bestSlot = slots[i];
    }
  }
  return bestSlot;
}

// Bọc nội dung Word / Excel / Ảnh / Text trong 1 lớp hỗ trợ Khoanh hộp Canvas + Ghi chú đồng bộ như PDF
function renderNonPdfWithDrawingSurface(innerHtml, pageNum = 1) {
  const otherOriginalWrapper = document.getElementById('otherOriginalWrapper');
  if (!otherOriginalWrapper) return null;

  otherOriginalWrapper.innerHTML = `
    <div id="pdf-page-slot-${pageNum}" data-page-num="${pageNum}" class="pdf-page-slot relative w-full min-h-[200px]">
      <div class="relative z-[1] nonpdf-content-body">${innerHtml}</div>
      <canvas class="pdf-drawing-canvas block absolute inset-0 z-[16]"></canvas>
    </div>`;

  const slotEl = otherOriginalWrapper.querySelector('.pdf-page-slot');
  if (slotEl) {
    setupDrawingInteractionsForSlot(slotEl, pageNum);
    setTimeout(() => syncDrawingCanvasSizeAndRedraw(slotEl, pageNum), 80);
    // Đồng bộ lại Canvas sau khi ảnh (nếu có) tải xong kích thước thật
    slotEl.querySelectorAll('img').forEach(img => {
      if (!img.complete) {
        img.addEventListener('load', () => syncDrawingCanvasSizeAndRedraw(slotEl, pageNum), { once: true });
      }
    });
  }
  return slotEl;
}

function renderTxtFileIntoOriginalWrapper(fileObj, txtRaw) {
  const cleanDisplayName = (fileObj?.fileName || "Văn bản").replace(/\.txt$/i, "");
  const highlightedHtml = highlightBothKeywordsInPlainText(txtRaw || "", pdfState.activeKw1, pdfState.activeKw2, true);
  const innerHtml = `
    <div class="max-w-4xl mx-auto py-2 px-1 sm:px-4 space-y-4">
      <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-[11px] font-extrabold text-slate-700 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded shrink-0">TXT</span>
          <h4 class="font-extrabold text-sm sm:text-base text-slate-900 truncate" title="${escapeHtml(fileObj?.fileName || '')}">${escapeHtml(cleanDisplayName)}</h4>
        </div>
      </div>
      <div class="text-slate-800 text-xs sm:text-sm leading-7 whitespace-pre-wrap break-words font-sans">${highlightedHtml}</div>
    </div>`;
  renderNonPdfWithDrawingSurface(innerHtml, 1);
}

function focusMarkElementInViewer(markEl, allMarks) {
  if (!markEl) return;
  if (allMarks && allMarks.length > 0) {
    allMarks.forEach(m => {
      m.style.outline = "";
      m.style.boxShadow = "";
    });
  }
  markEl.style.outline = "2px solid #A51C30";
  markEl.style.boxShadow = "0 0 10px rgba(165, 28, 48, 0.55)";
  markEl.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
}

// 1. TẢI DỮ LIỆU TỆP
export async function fetchAttachedFileBinary(docItem, fileId, onProgress) {
  const gId = docItem.docGroupId || docItem.id;
  const cacheKey = `${gId}_${fileId || 'main'}`;

  if (binaryCache.has(cacheKey)) return binaryCache.get(cacheKey);
  if (binaryCache.has(gId)) return binaryCache.get(gId);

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
    let bytesToDownload = currentCleanedPdfBytes;
    let mimeToSave = "application/pdf";

    if (!bytesToDownload) {
      const decoded = await fetchAttachedFileBinary(item, fileIdToGet);
      if (decoded && decoded.bytes) {
        bytesToDownload = decoded.bytes;
        mimeToSave = decoded.mime || mimeToSave;
      } else if ((targetFileObj?.fileType || "").toUpperCase() === "TXT" && currentLoadedTxtContent) {
        bytesToDownload = new TextEncoder().encode(currentLoadedTxtContent);
        mimeToSave = "text/plain;charset=utf-8";
      }
    }

    if (!bytesToDownload) { alert("Không tìm thấy dữ liệu gốc của tệp này."); return; }
    const blobUrl = URL.createObjectURL(new Blob([bytesToDownload], { type: mimeToSave }));
    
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
  currentLoadedTxtContent = "";
  currentNonPdfBaseHtml = "";
  activeParsedPptx = null;
  activeExcelSheetNames = [];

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

// Hàm rút gọn tên tệp thông minh
function buildSmartShortFileNamesMap(filesList, maxChars = 20) {
  const resultMap = new Map();
  if (!Array.isArray(filesList) || filesList.length === 0) return resultMap;

  const stripExt = (name) => (name || "Tệp").trim().replace(/\.[^/.]+$/, "").trim() || (name || "Tệp");
  const rawBases = filesList.map(f => stripExt(f.fileName));

  const afterSuffix = rawBases.map((base, idx) => {
    if (rawBases.length < 2) return base;
    let bestCut = 0;
    for (let j = 0; j < rawBases.length; j++) {
      if (j === idx) continue;
      const other = rawBases[j];
      let k = 0;
      const minLen = Math.min(base.length, other.length);
      while (k < minLen && base[base.length - 1 - k] === other[other.length - 1 - k]) k++;
      if (k >= 5) {
        const suffixPart = base.slice(base.length - k);
        const sepMatch = suffixPart.match(/[_\-\s(]/);
        if (sepMatch) {
          const cleanCut = k - sepMatch.index;
          if (cleanCut >= 5 && (base.length - cleanCut) >= 4 && cleanCut > bestCut) {
            bestCut = cleanCut;
          }
        }
      }
    }
    return bestCut > 0 ? base.slice(0, base.length - bestCut).replace(/[_\-\s]+$/, "").trim() : base;
  });

  const afterPrefix = afterSuffix.map((base, idx) => {
    if (afterSuffix.length < 2) return base;
    let bestCut = 0;
    for (let j = 0; j < afterSuffix.length; j++) {
      if (j === idx) continue;
      const other = afterSuffix[j];
      let k = 0;
      const minLen = Math.min(base.length, other.length);
      while (k < minLen && base[k] === other[k]) k++;
      if (k >= 4) {
        let tryPos = k;
        while (tryPos >= 4) {
          const prevChar = base[tryPos - 1];
          if (/[_\-\s]/.test(prevChar)) {
            const rem = base.slice(tryPos).replace(/^[_\-\s]+/, "").trim();
            if (rem.length >= 4 && /^[A-Za-zÀ-Ỹà-ỹ]/.test(rem)) {
              if (tryPos > bestCut) bestCut = tryPos;
              break;
            }
          }
          tryPos--;
        }
      }
    }
    return bestCut > 0 ? base.slice(bestCut).replace(/^[_\-\s]+/, "").trim() : base;
  });

  const truncateSmart = (str, limit) => {
    if (!str || str.length <= limit) return str;
    const sliced = str.slice(0, limit - 1).trim();
    const lastSpace = sliced.lastIndexOf(' ');
    if (lastSpace > Math.floor(limit * 0.55)) {
      return sliced.slice(0, lastSpace).trim() + '…';
    }
    return sliced + '…';
  };

  const shorts = afterPrefix.map(s => truncateSmart(s, maxChars));

  const counts = new Map();
  shorts.forEach(s => counts.set(s, (counts.get(s) || 0) + 1));

  filesList.forEach((f, idx) => {
    let finalLabel = shorts[idx];
    if ((counts.get(finalLabel) || 0) > 1 && afterPrefix[idx].length > maxChars) {
      const full = afterPrefix[idx];
      const headLen = Math.max(4, Math.floor((maxChars - 1) * 0.55));
      const tailLen = Math.max(3, maxChars - 1 - headLen);
      finalLabel = `${full.slice(0, headLen).trim()}…${full.slice(-tailLen).trim()}`;
    }
    resultMap.set(f.fileName, finalLabel);
    if (f.fileId) resultMap.set(f.fileId, finalLabel);
  });

  return resultMap;
}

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
  const maxChars = files.length <= 2 ? 34 : (files.length <= 3 ? 26 : (files.length <= 5 ? 20 : (files.length <= 8 ? 15 : 12)));
  const shortNamesMap = buildSmartShortFileNamesMap(files, maxChars);

  tabsList.innerHTML = files.map((f, idx) => {
    const isActive = activeFileId ? (f.fileId === activeFileId) : (idx === 0);
    const shortLabel = shortNamesMap.get(f.fileId) || shortNamesMap.get(f.fileName) || f.fileName;
    const cls = isActive ? 'bg-sky-600 text-white font-extrabold shadow-sm border border-sky-400' : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white border border-slate-700';
    return `
      <button type="button" onclick="window.switchViewerAttachedFile('${f.fileId}')" title="${escapeHtml(f.fileName)}" class="px-2 py-1 rounded-md text-[11px] sm:text-xs flex items-center gap-1.5 transition cursor-pointer ${cls}">
        ${getFileBadgeMini(f.fileType)}
        <span class="whitespace-nowrap">${escapeHtml(shortLabel)}</span>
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
  currentLoadedTxtContent = "";
  currentNonPdfBaseHtml = "";
  activeParsedPptx = null;
  activeExcelSheetNames = [];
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
  const currentFileType = (state.activeViewerFileItem?.fileType || "").toUpperCase();
  if (!currentDoc || currentFileType === "TXT" || currentFileType === "PPTX" || currentFileType === "PPT") {
    noteBox.classList.add('hidden');
    if (noteBtn) noteBtn.classList.add('hidden');
    return;
  }

  const kw1 = pdfState.activeKw1 || "";
  const kw2 = pdfState.activeKw2 || "";
  const pages = (currentDoc.indexedPages || []).filter(p => !p.isPageAnnotation && !p.isFileNameBlock && !p.isMetaBlock);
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

// 6. Xoay tài liệu 90 độ (hỗ trợ PDF, PowerPoint, Ảnh, Word, Excel, TXT)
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
  } else if ((currentFileType === 'PPTX' || currentFileType === 'PPT') && !state.isRawTextMode) {
    const pdfW = document.getElementById('pdfCanvasWrapper');
    if (pdfW) {
      pdfW.style.transform = pdfState.activeViewerRotation ? `rotate(${pdfState.activeViewerRotation}deg)` : '';
      pdfW.style.transformOrigin = 'center top';
    }
  } else {
    const otherW = document.getElementById('otherOriginalWrapper');
    if (otherW) {
      otherW.style.transform = pdfState.activeViewerRotation ? `rotate(${pdfState.activeViewerRotation}deg)` : '';
      otherW.style.transformOrigin = 'center top';
    }
  }
};

// 6.5. Bật / Tắt chế độ ẩn Watermark tức thì ngay tại trang đang đọc (không trôi trang)
function updateWatermarkButtonUI() {
  const btn = document.getElementById('viewerWatermarkBtn');
  if (!btn) return;
  const isPdf = ((state.activeViewerFileItem?.fileType || '').toUpperCase() === 'PDF') && !state.isRawTextMode;
  if (!isPdf) {
    btn.classList.add('hidden');
    btn.classList.remove('flex');
    return;
  }
  btn.classList.remove('hidden');
  btn.classList.add('flex');

  if (pdfState.hideWatermark) {
    btn.className = "h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg bg-sky-700/80 hover:bg-sky-600 text-white border border-sky-500/60 text-[11px] sm:text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap";
    btn.title = "Đang ẩn watermark (bấm để hiện lại watermark gốc)";
    btn.innerHTML = `<span>💧</span><span class="hidden md:inline">Ẩn WM</span>`;
  } else {
    btn.className = "h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-600 text-[11px] sm:text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap";
    btn.title = "Đang hiển thị nguyên bản có watermark (bấm để ẩn watermark)";
    btn.innerHTML = `<span>💧</span><span class="hidden md:inline">Giữ gốc</span>`;
  }
}

window.toggleWatermarkRemoval = async () => {
  pdfState.hideWatermark = !pdfState.hideWatermark;
  updateWatermarkButtonUI();

  const currentFileType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
  if (currentFileType !== 'PDF' || !pdfState.activePdfInstance || state.isRawTextMode) return;

  const slots = pdfState.cachedPdfSlotElements || [];
  for (let i = 0; i < slots.length; i++) {
    slots[i].dataset.rendered = "false";
  }

  const viewerScrollEl = document.getElementById('viewerScrollContainer');
  const visiblePages = [];
  if (viewerScrollEl) {
    const cRect = viewerScrollEl.getBoundingClientRect();
    for (let i = 0; i < slots.length; i++) {
      const r = slots[i].getBoundingClientRect();
      if (r.bottom >= cRect.top - 250 && r.top <= cRect.bottom + 250) {
        visiblePages.push(i + 1);
      }
    }
  }
  if (visiblePages.length === 0) visiblePages.push(pdfState.activePdfPage || 1);

  for (const p of visiblePages) {
    if (p >= 1 && p <= pdfState.activePdfInstance.numPages) {
      await renderSinglePdfPageSlot(p, false);
    }
  }
};

// 7. Tìm kiếm trong tệp ĐỒNG BỘ CHO MỌI ĐỊNH DẠNG (PDF, PowerPoint, Word, Excel, TXT)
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

function rebuildPptxSlotsWithHighlights() {
  const pdfCanvasWrapper = document.getElementById('pdfCanvasWrapper');
  if (!pdfCanvasWrapper || !activeParsedPptx) return;
  const createdSlots = renderPptxSlidesToWrapper(pdfCanvasWrapper, activeParsedPptx, pdfState.activeKw1, pdfState.activeKw2);
  pdfState.cachedPdfSlotElements = createdSlots;
  createdSlots.forEach((slotEl, idx) => {
    setupDrawingInteractionsForSlot(slotEl, idx + 1);
    setTimeout(() => syncDrawingCanvasSizeAndRedraw(slotEl, idx + 1), 80);
  });
}

async function scrollToMatchCenter(targetPageNum, keyword) {
  const currentFileType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
  const viewerScrollEl = document.getElementById('viewerScrollContainer');
  if (!viewerScrollEl) return;

  if (currentFileType === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const slotEl = document.getElementById(`pdf-page-slot-${targetPageNum}`);
    if (slotEl) {
      slotEl.dataset.rendered = "false";
      await renderSinglePdfPageSlot(targetPageNum, false);

      const bounds = getCombinedHighlightBoundsInSlot(slotEl);
      if (bounds) {
        const targetTop = slotEl.offsetTop + bounds.centerY - Math.round(viewerScrollEl.clientHeight / 2);
        viewerScrollEl.style.scrollBehavior = 'auto';
        viewerScrollEl.scrollTop = Math.max(0, targetTop);
        updateActivePageIndicators(targetPageNum);
        return;
      }
    }
  } else {
    const wrapper = getActiveViewerContentWrapper();
    if (wrapper) {
      const marks = wrapper.querySelectorAll('mark');
      if (marks.length > 0) {
        focusMarkElementInViewer(marks[0], marks);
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

  const currentFileType = (state.activeViewerFileItem?.fileType || "").toUpperCase();
  const isPdf = (currentFileType === 'PDF') && !state.isRawTextMode;
  const isPptx = (currentFileType === 'PPTX' || currentFileType === 'PPT') && !state.isRawTextMode;
  const isTxt = (currentFileType === 'TXT') && !state.isRawTextMode;
  const isWordOrExcel = ['DOCX', 'XLSX', 'XLS', 'CSV'].includes(currentFileType) && !state.isRawTextMode;

  pdfState.activeKw1 = rawTerm;
  pdfState.activeKw2 = "";

  // 1. Tìm trực tiếp & nhảy tiến/lùi từng vị trí <mark> cho TXT, Word, Excel, PowerPoint hoặc chế độ Văn bản
  if (isTxt || isWordOrExcel || isPptx || state.isRawTextMode) {
    if (isTxt && currentLoadedTxtContent) {
      renderTxtFileIntoOriginalWrapper(state.activeViewerFileItem, currentLoadedTxtContent);
    } else if (isWordOrExcel && currentNonPdfBaseHtml) {
      renderNonPdfWithDrawingSurface(currentNonPdfBaseHtml, 1);
      if (rawTerm) {
        const contentBody = document.querySelector('#otherOriginalWrapper .nonpdf-content-body');
        if (contentBody) highlightDomElementNodes(contentBody, rawTerm, "");
      }
    } else if (isPptx && activeParsedPptx) {
      rebuildPptxSlotsWithHighlights();
    } else if (state.isRawTextMode) {
      populateRawTextViewWithPageAnchors(state.activeViewerDoc, rawTerm, "");
    }

    if (!rawTerm) {
      if (countBadge) countBadge.textContent = "0 vị trí";
      return;
    }

    const wrapper = getActiveViewerContentWrapper();
    const marks = wrapper ? Array.from(wrapper.querySelectorAll('mark')) : [];
    if (marks.length > 0) {
      inDocMatchingPagesList = marks.map((_, i) => i);
      inDocCurrentMatchIndex = 0;
      if (countBadge) countBadge.textContent = `1/${marks.length} vị trí`;
      focusMarkElementInViewer(marks[0], marks);
      if (isPptx) {
        const parentSlot = marks[0].closest('.pdf-page-slot');
        const pNum = parseInt(parentSlot?.dataset?.pageNum || "1", 10);
        if (!isNaN(pNum)) updateActivePageIndicators(pNum);
      }
    } else {
      if (countBadge) countBadge.textContent = "0 vị trí";
    }
    return;
  }

  // 2. Tìm kiếm theo trang cho PDF (bao gồm cả nội dung trang và Ghi chú theo trang)
  if (!rawTerm) {
    if (countBadge) countBadge.textContent = "0 vị trí";
    return;
  }

  const q = parseSearchBoxQuery(rawTerm);
  const currentFileName = state.activeViewerFileItem?.fileName || "";
  const pages = (state.activeViewerDoc.indexedPages || []).filter(p => !p.isFileNameBlock && !p.isMetaBlock);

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
    if (hasMatch && !inDocMatchingPagesList.includes(p.pageNum)) {
      inDocMatchingPagesList.push(p.pageNum);
    }
  });

  inDocMatchingPagesList.sort((a, b) => a - b);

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
    if (isPdf) {
      await scrollToMatchCenter(inDocMatchingPagesList[inDocCurrentMatchIndex], rawTerm);
    }
  }
};

window.navigateInDocSearchResult = async (delta) => {
  const total = inDocMatchingPagesList.length;
  const countBadge = document.getElementById('inDocSearchCount');
  if (total === 0) return;

  inDocCurrentMatchIndex = (inDocCurrentMatchIndex + delta + total) % total;
  if (countBadge) countBadge.textContent = `${inDocCurrentMatchIndex + 1}/${total} vị trí`;

  const currentFileType = (state.activeViewerFileItem?.fileType || "").toUpperCase();
  const isPdfOrig = (currentFileType === 'PDF') && !state.isRawTextMode;

  if (!isPdfOrig) {
    const wrapper = getActiveViewerContentWrapper();
    const marks = wrapper ? Array.from(wrapper.querySelectorAll('mark')) : [];
    const targetMark = marks[inDocCurrentMatchIndex];
    if (targetMark) {
      focusMarkElementInViewer(targetMark, marks);
      if (currentFileType === 'PPTX' || currentFileType === 'PPT') {
        const parentSlot = targetMark.closest('.pdf-page-slot');
        const pNum = parseInt(parentSlot?.dataset?.pageNum || "1", 10);
        if (!isNaN(pNum)) updateActivePageIndicators(pNum);
      }
      return;
    }
  }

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

// ============================================================================
// 8. CẢM BIẾN PHÓNG TO / THU NHỎ 2 NGÓN TAY CHUẨN PIXEL CHO MỌI ĐỊNH DẠNG
// ============================================================================
export function setupMobilePinchToZoomGesture() {
  const container = document.getElementById('viewerScrollContainer');
  if (!container || container.dataset.pinchBound === 'true') return;
  container.dataset.pinchBound = 'true';

  const commitPinchGesture = () => {
    if (!isPinchingNow) return;
    isPinchingNow = false;
    initialPinchDistance = 0;

    isTouchFlingLocked = true;
    clearTimeout(pinchLockTimer);
    pinchLockTimer = setTimeout(() => { isTouchFlingLocked = false; }, 280);

    const isPdf = ((state.activeViewerFileItem?.fileType || 'PDF').toUpperCase() === 'PDF') && !state.isRawTextMode;
    const wrapper = getActiveViewerContentWrapper();
    const anchorEl = pinchAnchorSlot;

    if (wrapper && lastPinchRatio > 0 && Math.abs(lastPinchRatio - 1.0) > 0.02) {
      const finalScale = Math.max(0.4, Math.min(3.5, Number((initialScaleOnPinch * lastPinchRatio).toFixed(2))));

      pdfState.isProgrammaticScrolling = true;
      container.style.scrollBehavior = 'auto';

      wrapper.style.transform = '';
      wrapper.style.willChange = '';

      if (isPdf && pdfState.activePdfInstance) {
        pdfState.activePdfScale = finalScale;
        applyLivePdfSlotsScale(finalScale);

        if (anchorEl) {
          const newRect = anchorEl.getBoundingClientRect();
          const pointNowX = newRect.left + (pinchAnchorRelX * newRect.width);
          const pointNowY = newRect.top + (pinchAnchorRelY * newRect.height);
          const deltaX = pointNowX - pinchCurrentFocalClientX;
          const deltaY = pointNowY - pinchCurrentFocalClientY;

          container.scrollTop = Math.max(0, container.scrollTop + deltaY);
          container.scrollLeft = Math.max(0, container.scrollLeft + deltaX);

          const anchorPageNum = parseInt(anchorEl.dataset?.pageNum || "", 10);
          if (!isNaN(anchorPageNum) && anchorPageNum >= 1) {
            updateActivePageIndicators(anchorPageNum);
          }
        }

        setTimeout(() => {
          pdfState.isProgrammaticScrolling = false;
          scheduleSharpPdfReRenderAtCurrentScale();
        }, 280);
      } else {
        state.activeDocZoom = finalScale;
        applyNonPdfZoomAndRotation();

        requestAnimationFrame(() => {
          if (anchorEl) {
            const newRect = anchorEl.getBoundingClientRect();
            const pointNowX = newRect.left + (pinchAnchorRelX * newRect.width);
            const pointNowY = newRect.top + (pinchAnchorRelY * newRect.height);
            container.scrollTop = Math.max(0, container.scrollTop + (pointNowY - pinchCurrentFocalClientY));
            container.scrollLeft = Math.max(0, container.scrollLeft + (pointNowX - pinchCurrentFocalClientX));
          }
          setTimeout(() => {
            pdfState.isProgrammaticScrolling = false;
            redrawAllVisibleDrawings();
          }, 180);
        });
      }
    } else if (wrapper) {
      wrapper.style.transform = '';
      wrapper.style.willChange = '';
    }

    lastPinchRatio = 1.0;
    pinchAnchorSlot = null;
  };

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

      const fType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
      const isPdf = (fType === 'PDF') && !state.isRawTextMode;
      const isPptx = (fType === 'PPTX' || fType === 'PPT') && !state.isRawTextMode;
      initialScaleOnPinch = isPdf ? (pdfState.activePdfScale || 1.20) : (state.activeDocZoom || 1.0);

      const wrapper = getActiveViewerContentWrapper();
      if (!wrapper) return;

      const focalClientX = (t1.clientX + t2.clientX) / 2;
      const focalClientY = (t1.clientY + t2.clientY) / 2;
      pinchStartFocalClientX = focalClientX;
      pinchStartFocalClientY = focalClientY;
      pinchCurrentFocalClientX = focalClientX;
      pinchCurrentFocalClientY = focalClientY;

      if ((isPdf && pdfState.activePdfInstance) || (isPptx && activeParsedPptx)) {
        pinchAnchorSlot = findPdfSlotAtClientY(focalClientY);
        if (pinchAnchorSlot) {
          const sRect = pinchAnchorSlot.getBoundingClientRect();
          pinchAnchorRelX = (focalClientX - sRect.left) / Math.max(1, sRect.width);
          pinchAnchorRelY = (focalClientY - sRect.top) / Math.max(1, sRect.height);
        }
      } else {
        pinchAnchorSlot = wrapper;
        const wRectInit = wrapper.getBoundingClientRect();
        pinchAnchorRelX = (focalClientX - wRectInit.left) / Math.max(1, wRectInit.width);
        pinchAnchorRelY = (focalClientY - wRectInit.top) / Math.max(1, wRectInit.height);
      }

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
      if (e.cancelable) e.preventDefault();

      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDistance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      lastPinchRatio = currentDistance / initialPinchDistance;

      const projectedScale = initialScaleOnPinch * lastPinchRatio;
      if (projectedScale < 0.4) lastPinchRatio = 0.4 / initialScaleOnPinch;
      if (projectedScale > 3.5) lastPinchRatio = 3.5 / initialScaleOnPinch;

      const focalClientX = (t1.clientX + t2.clientX) / 2;
      const focalClientY = (t1.clientY + t2.clientY) / 2;
      pinchCurrentFocalClientX = focalClientX;
      pinchCurrentFocalClientY = focalClientY;

      const panDx = focalClientX - pinchStartFocalClientX;
      const panDy = focalClientY - pinchStartFocalClientY;

      const wrapper = getActiveViewerContentWrapper();
      if (wrapper) {
        wrapper.style.transform = `translate3d(${panDx}px, ${panDy}px, 0) scale3d(${lastPinchRatio}, ${lastPinchRatio}, 1)`;
      }
    }
  }, { passive: false });

  container.addEventListener('touchend', (e) => {
    if (isPinchingNow && (!e.touches || e.touches.length < 2)) {
      commitPinchGesture();
    }
  }, { passive: true });

  container.addEventListener('touchcancel', () => {
    if (isPinchingNow) {
      commitPinchGesture();
    }
  }, { passive: true });
}

// ============================================================================
// 8.5. BẤM GIỮ CHUỘT TRÁI KÉO DI CHUYỂN XEM TÀI LIỆU MỌI HƯỚNG (PC)
// - Mặc định bật cho tất cả định dạng gốc (PDF, Word, Excel, Ảnh, PowerPoint, Text)
// - Tự động nhường chuột khi bật Khoanh hộp, khi giữ phím Shift để bôi đen chữ,
//   khi ở chế độ Văn bản sạch, hoặc khi bấm trực tiếp lên thanh cuộn
// ============================================================================
function setupDesktopMouseDragPan() {
  const container = document.getElementById('viewerScrollContainer');
  if (!container || container.dataset.dragPanBound === 'true') return;
  container.dataset.dragPanBound = 'true';

  let isMouseDraggingPan = false;
  let dragPanStartX = 0;
  let dragPanStartY = 0;
  let dragPanOriginScrollLeft = 0;
  let dragPanOriginScrollTop = 0;

  const canContainerPan = () => {
    return (container.scrollWidth > container.clientWidth + 2) || (container.scrollHeight > container.clientHeight + 2);
  };

  const updateHoverCursor = (shiftHeld = false) => {
    if (isMouseDraggingPan) return;
    const shouldGrab = !shiftHeld && !pdfState.isDrawingMode && !state.isRawTextMode && canContainerPan();
    const desired = shouldGrab ? 'grab' : '';
    if (container.style.cursor !== desired) {
      container.style.cursor = desired;
    }
  };

  const stopMouseDragPan = () => {
    if (!isMouseDraggingPan) return;
    isMouseDraggingPan = false;
    container.style.userSelect = '';
    updateHoverCursor(false);
  };

  container.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.shiftKey || pdfState.isDrawingMode || state.isRawTextMode) return;
    if (e.target && e.target.closest && e.target.closest('button, a, input, textarea, select')) return;

    // Không can thiệp nếu người dùng bấm trực tiếp lên thanh cuộn dọc/ngang
    const rect = container.getBoundingClientRect();
    if ((e.clientX - rect.left) >= container.clientWidth || (e.clientY - rect.top) >= container.clientHeight) return;

    if (!canContainerPan()) return;

    isMouseDraggingPan = true;
    dragPanStartX = e.clientX;
    dragPanStartY = e.clientY;
    dragPanOriginScrollLeft = container.scrollLeft;
    dragPanOriginScrollTop = container.scrollTop;

    container.style.cursor = 'grabbing';
    container.style.userSelect = 'none';
    container.style.scrollBehavior = 'auto';
    e.preventDefault();
  });

  container.addEventListener('mousemove', (e) => {
    if (!isMouseDraggingPan) {
      updateHoverCursor(e.shiftKey);
    }
  }, { passive: true });

  window.addEventListener('mousemove', (e) => {
    if (!isMouseDraggingPan) return;
    if (pdfState.isDrawingMode) {
      stopMouseDragPan();
      return;
    }
    const dx = e.clientX - dragPanStartX;
    const dy = e.clientY - dragPanStartY;
    container.scrollLeft = dragPanOriginScrollLeft - dx;
    container.scrollTop = dragPanOriginScrollTop - dy;
  });

  window.addEventListener('mouseup', stopMouseDragPan);
  window.addEventListener('blur', stopMouseDragPan);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Shift' && !isMouseDraggingPan) updateHoverCursor(true);
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'Shift' && !isMouseDraggingPan) updateHoverCursor(false);
  });
}

setupDesktopMouseDragPan();

// ============================================================================
// 9. NHẢY TỚI TRANG / SLIDE / VỊ TRÍ GHI CHÚ ĐỒNG BỘ CHO MỌI ĐỊNH DẠNG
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

      await renderSinglePdfPageSlot(clamped, true);

      const bounds = getCombinedHighlightBoundsInSlot(slotEl);
      if (bounds) {
        const clusterCenterYInSlot = bounds.centerY;
        const targetTop = slotEl.offsetTop + clusterCenterYInSlot - Math.round(viewerScrollEl.clientHeight / 2);
        viewerScrollEl.scrollTop = Math.max(0, targetTop);
      } else {
        const targetTop = slotEl.offsetTop + (slotEl.offsetHeight * scrollRatio) - Math.round(viewerScrollEl.clientHeight / 2);
        viewerScrollEl.scrollTop = Math.max(0, targetTop);
      }

      setTimeout(() => { 
        pdfState.isProgrammaticScrolling = false; 
        updateActivePageIndicators(clamped);
      }, 150);
    }
  } else if ((currentFileType === 'PPTX' || currentFileType === 'PPT') && activeParsedPptx && !state.isRawTextMode) {
    const clamped = Math.max(1, Math.min(p, activeParsedPptx.totalSlides || 1));
    const pdfW = document.getElementById('pdfCanvasWrapper');
    const slotEl = pdfW?.querySelector(`#pdf-page-slot-${clamped}`);
    if (slotEl && viewerScrollEl) {
      pdfState.isProgrammaticScrolling = true;
      viewerScrollEl.style.scrollBehavior = 'auto';
      const firstMark = slotEl.querySelector('mark');
      if (firstMark && scrollRatio === 0.42) {
        firstMark.scrollIntoView({ behavior: 'auto', block: 'center' });
      } else {
        const cRect = viewerScrollEl.getBoundingClientRect();
        const sRect = slotEl.getBoundingClientRect();
        const targetPointY = sRect.top + (sRect.height * scrollRatio);
        const centerViewportY = cRect.top + (cRect.height / 2);
        viewerScrollEl.scrollTop = Math.max(0, viewerScrollEl.scrollTop + (targetPointY - centerViewportY));
      }
      setTimeout(() => {
        pdfState.isProgrammaticScrolling = false;
        if (pdfState.onPageChangeCallback) pdfState.onPageChangeCallback(clamped);
      }, 140);
    }
  } else if (!state.isRawTextMode) {
    const otherW = document.getElementById('otherOriginalWrapper');
    if (otherW && !otherW.classList.contains('hidden') && viewerScrollEl) {
      const cRect = viewerScrollEl.getBoundingClientRect();
      const sRect = otherW.getBoundingClientRect();
      const targetPointY = sRect.top + (sRect.height * scrollRatio);
      const centerViewportY = cRect.top + (cRect.height / 2);
      viewerScrollEl.style.scrollBehavior = 'auto';
      viewerScrollEl.scrollTop = Math.max(0, viewerScrollEl.scrollTop + (targetPointY - centerViewportY));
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
  const activeFileType = (activeFile?.fileType || "").toUpperCase();
  const allFiles = item.filesList || [];
  const hasMultipleFiles = allFiles.length > 1;

  const allIndexedPages = (item.indexedPages || []).filter(p => !p.isPageAnnotation && !p.isFileNameBlock && !p.isMetaBlock);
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

  const unitLabel = (activeFileType === 'PPTX' || activeFileType === 'PPT') ? 'Slide' : 'Trang';

  let fullHtml = `
    <div class="bg-slate-100/80 border border-slate-200 rounded-lg px-3.5 py-2 mb-6 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="text-xs font-bold text-[#A51C30]">📄 Đang xem văn bản của tệp:</span>
        <span class="font-extrabold text-xs text-slate-800 truncate">${escapeHtml(activeFileName || item.title)}</span>
      </div>
      <span class="text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-full shrink-0">
        Tổng cộng ${fileSpecificPages.length} ${unitLabel.toLowerCase()}
      </span>
    </div>`;

  fileSpecificPages.forEach((p, idx) => {
    const pageNumDisplay = p.pageNum || (idx + 1);
    const tagLabel = p.sheetName ? `Sheet: ${p.sheetName}` : `${unitLabel} ${pageNumDisplay}`;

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

// 12. DỰNG NỘI DUNG TÀI LIỆU ĐỒNG BỘ MỌI ĐỊNH DẠNG (PDF, PPTX, WORD, EXCEL, ẢNH, TXT)
export async function loadAndDisplayViewerFile(fileObj, targetPageNum = 1) {
  activeViewerLoadSessionId++;
  const thisSessionId = activeViewerLoadSessionId;

  cleanupContinuousPdfObserver();
  revokeViewerBlobUrls();

  state.activeViewerFileItem = fileObj;
  pdfState.activeViewerFileItem = fileObj;
  pdfState.activePdfInstance = null;
  pdfState.activePdfPage = targetPageNum || 1;
  pdfState.activeViewerRotation = 0;
  state.activeDocZoom = 1.0;
  state.isRawTextMode = false;
  currentCleanedPdfBytes = null;
  currentLoadedTxtContent = "";
  currentNonPdfBaseHtml = "";
  activeParsedPptx = null;
  activeExcelSheetNames = [];

  setupMobilePinchToZoomGesture();

  const pdfControls = document.getElementById('pdfControls');
  const matchedPagesBar = document.getElementById('matchedPagesBar');
  const viewerLoading = document.getElementById('viewerLoading');
  const viewerLoadingText = document.getElementById('viewerLoadingText');
  const pdfCanvasWrapper = document.getElementById('pdfCanvasWrapper');
  const otherOriginalWrapper = document.getElementById('otherOriginalWrapper');
  const rawTextWrapper = document.getElementById('rawTextWrapper');
  const switchModeBtn = document.getElementById('switchModeBtn');
  const activeFileMetaBadge = document.getElementById('activeFileMetaBadge');

  // Dọn sạch wrapper cũ để tuyệt đối không trùng ID slot giữa các định dạng
  if (pdfCanvasWrapper) {
    pdfCanvasWrapper.innerHTML = "";
    pdfCanvasWrapper.style.transform = "";
    pdfCanvasWrapper.style.zoom = 1;
  }
  if (otherOriginalWrapper) { 
    otherOriginalWrapper.innerHTML = "";
    otherOriginalWrapper.style.transform = ""; 
    otherOriginalWrapper.style.zoom = 1; 
  }
  if (rawTextWrapper) rawTextWrapper.style.zoom = 1;

  const currentFileType = fileObj ? (fileObj.fileType || 'TEXT').toUpperCase() : 'TEXT';
  pdfState.hideWatermark = false;
  updateWatermarkButtonUI();

  if (window.renderLeftPageNotesSidebar) window.renderLeftPageNotesSidebar();
  if (window.updateLeftSidebarCurrentPageIndicator) window.updateLeftSidebarCurrentPageIndicator(targetPageNum || 1);

  const vBadge = document.getElementById('viewerBadge');
  if (vBadge) vBadge.textContent = `${currentFileType} GỐC`;
  if (switchModeBtn) switchModeBtn.textContent = "Văn bản";

  const vDownloadBtn = document.getElementById('viewerDownloadBtn');
  if (vDownloadBtn && state.activeViewerDoc) {
    vDownloadBtn.onclick = () => window.downloadOrOpenFile(state.activeViewerDoc.id, 'download', fileObj?.fileId);
  }

  if (activeFileMetaBadge) {
    activeFileMetaBadge.textContent = "";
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

    // 12.1. TỆP VĂN BẢN (.TXT)
    if (currentFileType === 'TXT') {
      let txtContent = "";
      const activeFileNameLower = (fileObj.fileName || "").trim().toLowerCase();
      const matchedTxtPages = (state.activeViewerDoc?.indexedPages || []).filter(
        p => !p.isNote && !p.isPageAnnotation && !p.isFileNameBlock && !p.isMetaBlock && p.fileName && p.fileName.trim().toLowerCase() === activeFileNameLower
      );
      if (matchedTxtPages.length > 0) {
        txtContent = matchedTxtPages.map(p => (p.rawText || "").trim()).filter(Boolean).join("\n\n");
      }

      if (!txtContent) {
        const decodedTxt = await fetchAttachedFileBinary(state.activeViewerDoc, fileObj.fileId, (msg) => {
          if (thisSessionId === activeViewerLoadSessionId && viewerLoadingText) {
            viewerLoadingText.textContent = msg;
          }
        });
        if (thisSessionId !== activeViewerLoadSessionId) return;
        if (decodedTxt && decodedTxt.bytes) {
          txtContent = cleanAndNormalizeVietnameseText(new TextDecoder('utf-8').decode(decodedTxt.bytes));
        }
      }

      currentLoadedTxtContent = txtContent || "";
      renderTxtFileIntoOriginalWrapper(fileObj, currentLoadedTxtContent || "(Tệp văn bản trống)");
      const zoomLbl = document.getElementById('pdfZoomLabel');
      if (zoomLbl) zoomLbl.textContent = "100%";

      if (viewerLoading) viewerLoading.classList.add('hidden');
      if (otherOriginalWrapper) otherOriginalWrapper.classList.remove('hidden');
      setTimeout(() => {
        const m = otherOriginalWrapper?.querySelector('mark');
        if (m) m.scrollIntoView({ behavior: 'auto', block: 'center' });
      }, 100);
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

    // 12.2. PDF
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

    // 12.3. POWERPOINT (.PPTX)
    } else if (currentFileType === 'PPTX') {
      if (viewerLoadingText) viewerLoadingText.textContent = "Đang dựng các Slide PowerPoint...";
      const parsed = await parsePptxBuffer(decoded.bytes.slice(0), { loadImages: true });
      if (thisSessionId !== activeViewerLoadSessionId) return;

      activeParsedPptx = parsed;
      if (Array.isArray(parsed.blobUrls)) {
        parsed.blobUrls.forEach(u => state.activeViewerBlobUrls.push(u));
      }

      if (viewerLoading) viewerLoading.classList.add('hidden');
      if (pdfCanvasWrapper) {
        pdfCanvasWrapper.classList.remove('hidden');
        pdfCanvasWrapper.classList.add('flex');
        const createdSlots = renderPptxSlidesToWrapper(pdfCanvasWrapper, parsed, pdfState.activeKw1, pdfState.activeKw2);
        pdfState.cachedPdfSlotElements = createdSlots;
        createdSlots.forEach((slotEl, idx) => {
          setupDrawingInteractionsForSlot(slotEl, idx + 1);
          setTimeout(() => syncDrawingCanvasSizeAndRedraw(slotEl, idx + 1), 100);
          slotEl.querySelectorAll('img').forEach(img => {
            if (!img.complete) {
              img.addEventListener('load', () => syncDrawingCanvasSizeAndRedraw(slotEl, idx + 1), { once: true });
            }
          });
        });
      }

      const zoomLbl = document.getElementById('pdfZoomLabel');
      if (zoomLbl) zoomLbl.textContent = "100%";

      const targetSlide = Math.max(1, Math.min(targetPageNum || 1, parsed.totalSlides || 1));
      setTimeout(() => {
        window.goToPdfPageWithOffset(targetSlide, 0.42);
      }, 90);

    // 12.4. WORD (.DOCX)
    } else if (currentFileType === 'DOCX') {
      if (viewerLoadingText) viewerLoadingText.textContent = "Đang dựng tài liệu Word...";
      if (otherOriginalWrapper && window.mammoth) {
        const htmlResult = (await window.mammoth.convertToHtml({ arrayBuffer: decoded.bytes.buffer.slice(0) })).value;
        currentNonPdfBaseHtml = htmlResult;
        renderNonPdfWithDrawingSurface(htmlResult, 1);
        const contentBody = otherOriginalWrapper.querySelector('.nonpdf-content-body');
        if (contentBody) highlightDomElementNodes(contentBody, pdfState.activeKw1, pdfState.activeKw2);
        const zoomLbl = document.getElementById('pdfZoomLabel');
        if (zoomLbl) zoomLbl.textContent = "100%";
        if (viewerLoading) viewerLoading.classList.add('hidden'); 
        otherOriginalWrapper.classList.remove('hidden');
        setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' }); }, 120);
      }

    // 12.5. EXCEL (.XLSX, .XLS, .CSV)
    } else if (['XLSX', 'XLS', 'CSV'].includes(currentFileType)) {
      if (viewerLoadingText) viewerLoadingText.textContent = "Đang dựng bảng tính Excel...";
      if (window.XLSX && otherOriginalWrapper) {
        const workbook = window.XLSX.read(decoded.bytes, { type: 'array' });
        activeExcelSheetNames = Array.isArray(workbook.SheetNames) ? [...workbook.SheetNames] : [];
        let html = "";
        workbook.SheetNames.forEach(sName => {
          html += `<div class="mb-8" data-sheet-name="${escapeHtml(sName)}"><h4 class="font-bold text-xs sm:text-sm bg-slate-800 text-white px-3.5 py-2 rounded-t">Sheet: ${escapeHtml(sName)}</h4>${window.XLSX.utils.sheet_to_html(workbook.Sheets[sName])}</div>`;
        });
        currentNonPdfBaseHtml = html;
        renderNonPdfWithDrawingSurface(html, 1);
        const contentBody = otherOriginalWrapper.querySelector('.nonpdf-content-body');
        if (contentBody) highlightDomElementNodes(contentBody, pdfState.activeKw1, pdfState.activeKw2);
        const zoomLbl = document.getElementById('pdfZoomLabel');
        if (zoomLbl) zoomLbl.textContent = "100%";
        if (viewerLoading) viewerLoading.classList.add('hidden'); 
        otherOriginalWrapper.classList.remove('hidden');
        setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' }); }, 120);
      }

    // 12.6. ẢNH (.PNG, .JPG, .JPEG, .WEBP)
    } else if (['PNG', 'JPG', 'JPEG', 'WEBP'].includes(currentFileType)) {
      const imgUrl = URL.createObjectURL(new Blob([decoded.bytes], { type: decoded.mime }));
      state.activeViewerBlobUrls.push(imgUrl);
      if (otherOriginalWrapper) {
        const imgHtml = `<div class="text-center"><img src="${imgUrl}" class="max-w-full h-auto mx-auto rounded shadow select-none" /></div>`;
        currentNonPdfBaseHtml = imgHtml;
        renderNonPdfWithDrawingSurface(imgHtml, 1);
        const zoomLbl = document.getElementById('pdfZoomLabel');
        if (zoomLbl) zoomLbl.textContent = "100%";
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
    if (thisSessionId === activeViewerLoadSessionId && viewerLoading && !viewerLoading.classList.contains('hidden') && (pdfState.activePdfInstance || activeParsedPptx)) {
      viewerLoading.classList.add('hidden');
    }
  }
}

// 13. Đồng bộ trang / Slide đang xem
pdfState.onPageChangeCallback = (newPageNum) => {
  const fType = (state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
  const unitLabel = (fType === 'PPTX' || fType === 'PPT') ? 'Slide' : 'Trang';

  document.querySelectorAll('.page-chip-btn').forEach(btn => {
    const isCurrent = parseInt(btn.dataset.page, 10) === newPageNum && (!btn.dataset.filename || btn.dataset.filename === state.activeViewerFileItem?.fileName);
    const isDistant = btn.dataset.distant === "1";
    btn.className = isCurrent 
      ? "page-chip-btn bg-amber-400 text-slate-950 font-extrabold px-2 py-0.5 rounded text-[11px] sm:text-xs shadow cursor-pointer" 
      : `page-chip-btn ${isDistant ? 'bg-slate-900 text-slate-400 border-slate-800' : 'bg-slate-800 text-slate-200 border-slate-700'} hover:bg-slate-700 border px-2 py-0.5 rounded text-[11px] sm:text-xs cursor-pointer`;
  });

  const slotEl = document.getElementById(`pdf-page-slot-${newPageNum}`);
  const countBadge = document.getElementById('pageHighlightCountBadge');
  if (countBadge) {
    if (pdfState.activeKw1 || pdfState.activeKw2) {
      countBadge.classList.remove('hidden');
      const hlCount = slotEl && slotEl.dataset.hlCount !== undefined ? parseInt(slotEl.dataset.hlCount, 10) : null;
      countBadge.textContent = hlCount !== null && hlCount > 0 ? `${unitLabel} ${newPageNum}: ${hlCount} vị trí` : `${unitLabel} ${newPageNum}`;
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
    (item.indexedPages || []).filter(p => !p.isFileNameBlock && !p.isMetaBlock).forEach(p => {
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
  const chipShortNamesMap = hasMultipleFiles ? buildSmartShortFileNamesMap(item.filesList || [], 15) : new Map();

  list.innerHTML = state.activeRankedMatchedPages.map((rp, idx) => {
    const isCurrent = rp.pageNum === activePage && (!rp.pageObj?.fileName || rp.pageObj.fileName === state.activeViewerFileItem?.fileName);
    const isBest = idx === 0, isDistant = !rp.isCloseMatch;
    const isPageAnn = Boolean(rp.pageObj?.isPageAnnotation);
    const matchingFileObj = (rp.pageObj?.fileId ? (item.filesList || []).find(f => f.fileId === rp.pageObj.fileId) : null)
      || (item.filesList || []).find(f => f.fileName === rp.pageObj?.fileName);
    const rpFileType = (matchingFileObj?.fileType || rp.pageObj?.fileType || state.activeViewerFileItem?.fileType || 'PDF').toUpperCase();
    const isPptxItem = (rpFileType === 'PPTX' || rpFileType === 'PPT');

    const cls = isCurrent 
      ? 'bg-amber-400 text-slate-950 font-extrabold shadow' 
      : (isDistant ? 'bg-slate-900 text-slate-400 border border-slate-800 hover:bg-slate-800' : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700');
    
    let pageShortLabel = isPptxItem
      ? `Slide ${rp.pageNum}`
      : (hasMultipleFiles ? `Tr.${rp.pageNum}` : `Trang ${rp.pageNum}`);
    if (isPageAnn) {
      pageShortLabel = isPptxItem ? `📌 Ghi chú Slide ${rp.pageNum}` : `📌 Ghi chú Tr.${rp.pageNum}`;
    } else if (rp.pageObj?.sheetName) {
      pageShortLabel = `Sheet: ${rp.pageObj.sheetName}`;
    } else if (rp.pageObj?.isNote) {
      pageShortLabel = `Ghi chú`;
    }

    let chipLabel = pageShortLabel;
    let fullTooltip = pageShortLabel;
    if (hasMultipleFiles && rp.pageObj?.fileName) {
      const shortFile = chipShortNamesMap.get(rp.pageObj.fileName) || rp.pageObj.fileName.replace(/\.[^/.]+$/, "").slice(0, 15);
      chipLabel = `${shortFile} • ${pageShortLabel}`;
      fullTooltip = `${rp.pageObj.fileName} • ${pageShortLabel}`;
    }

    const targetFileIdParam = matchingFileObj ? matchingFileObj.fileId : '';
    const scrollRatioParam = (isPageAnn && rp.pageObj?.annotationScrollRatio !== undefined) ? rp.pageObj.annotationScrollRatio : 0.42;

    return `<button type="button" title="${escapeHtml(fullTooltip)}" data-page="${rp.pageNum}" data-filename="${escapeHtml(rp.pageObj?.fileName || '')}" data-distant="${isDistant ? '1' : '0'}" onclick="window.goToMatchedPosition(${rp.pageNum}, '${targetFileIdParam}', ${scrollRatioParam})" class="page-chip-btn ${cls} px-2 py-0.5 rounded text-[11px] sm:text-xs transition cursor-pointer">${isBest ? '★ ' : ''}${escapeHtml(chipLabel)}</button>`;
  }).join('');
}

window.goToMatchedPosition = async (pageNum, targetFileId, scrollRatio = 0.42) => {
  if (targetFileId && state.activeViewerFileItem?.fileId !== targetFileId) {
    await window.switchViewerAttachedFile(targetFileId);
  }
  await window.goToPdfPageWithOffset(pageNum, scrollRatio);
};

// 14. Chuyển trang / Theo dõi cuộn (hỗ trợ cả PDF lẫn PowerPoint từng Slide)
window.goToPdfPage = async (val) => {
  await window.goToPdfPageWithOffset(val, 0.42);
};

const viewerScrollContainerEl = document.getElementById('viewerScrollContainer');
if (viewerScrollContainerEl) {
  let scrollTrackTimer = null;
  viewerScrollContainerEl.addEventListener('scroll', () => {
    const hasPagedSlots = Boolean(pdfState.activePdfInstance || activeParsedPptx);
    if (pdfState.isProgrammaticScrolling || state.isRawTextMode || !hasPagedSlots) return;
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
        pdfState.activePdfPage = bestPage;
        if (pdfState.activePdfInstance) {
          updateActivePageIndicators(bestPage);
        } else if (pdfState.onPageChangeCallback) {
          pdfState.onPageChangeCallback(bestPage);
        }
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
  activeParsedPptx = null;
  activeExcelSheetNames = [];
  currentNonPdfBaseHtml = "";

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
  const fType = (state.activeViewerFileItem?.fileType || '').toUpperCase();
  const isPptx = (fType === 'PPTX' || fType === 'PPT') && !state.isRawTextMode;
  const pdfW = document.getElementById('pdfCanvasWrapper');
  const ow = document.getElementById('otherOriginalWrapper');
  const rw = document.getElementById('rawTextWrapper');
  const zoom = state.activeDocZoom || 1.0;

  if (isPptx && pdfW) {
    pdfW.style.zoom = zoom;
  } else {
    if (ow) ow.style.zoom = zoom;
    if (rw) rw.style.zoom = zoom;
  }

  const zoomLbl = document.getElementById('pdfZoomLabel');
  if (zoomLbl) zoomLbl.textContent = `${Math.round(zoom * 100)}%`;
}

// 16. PHÓNG TO / THU NHỎ ĐỒNG BỘ CHO TẤT CẢ ĐỊNH DẠNG
window.zoomPdf = async (delta) => {
  if ((state.activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const oldScale = pdfState.activePdfScale;
    const newScale = Math.max(0.35, Math.min(3.5, Number((oldScale + delta).toFixed(2))));
    if (newScale === oldScale) return;

    const curPage = pdfState.activePdfPage || 1;
    const slotEl = document.getElementById(`pdf-page-slot-${curPage}`);
    const container = document.getElementById('viewerScrollContainer');

    let currentRatioInPage = 0.42;
    let bounds = null;

    if (slotEl && container) {
      bounds = getCombinedHighlightBoundsInSlot(slotEl);
      if (slotEl.offsetHeight > 0) {
        const relY = (container.scrollTop + container.clientHeight * 0.5) - slotEl.offsetTop;
        currentRatioInPage = Math.max(0, Math.min(1, relY / slotEl.offsetHeight));
      }
    }

    pdfState.activePdfScale = newScale;
    applyLivePdfSlotsScale(newScale);

    if (slotEl && container) {
      pdfState.isProgrammaticScrolling = true;
      container.style.scrollBehavior = 'auto';

      if (bounds) {
        const prevRenderedScale = parseFloat(slotEl.dataset.renderedScale) || oldScale;
        const scaleRatio = newScale / prevRenderedScale;
        const clusterCenterYInSlot = bounds.centerY * scaleRatio;
        const desiredScrollTop = slotEl.offsetTop + clusterCenterYInSlot - Math.round(container.clientHeight / 2);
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
    setTimeout(() => redrawAllVisibleDrawings(), 80);
  }
};

window.resetViewerZoom = async () => {
  if ((state.activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const curPage = pdfState.activePdfPage || 1;
    const slotEl = document.getElementById(`pdf-page-slot-${curPage}`);
    const container = document.getElementById('viewerScrollContainer');
    const bounds = slotEl ? getCombinedHighlightBoundsInSlot(slotEl) : null;

    pdfState.activePdfScale = await computeOptimalInitialPdfScale(pdfState.activePdfInstance, pdfState.activeViewerRotation || 0);
    applyLivePdfSlotsScale(pdfState.activePdfScale);

    if (slotEl && container) {
      pdfState.isProgrammaticScrolling = true;
      container.style.scrollBehavior = 'auto';

      if (bounds) {
        const prevRenderedScale = parseFloat(slotEl.dataset.renderedScale) || 1.20;
        const scaleRatio = pdfState.activePdfScale / prevRenderedScale;
        const clusterCenterYInSlot = bounds.centerY * scaleRatio;
        const desiredScrollTop = slotEl.offsetTop + clusterCenterYInSlot - Math.round(container.clientHeight / 2);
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
    setTimeout(() => redrawAllVisibleDrawings(), 80);
  }
};

window.toggleViewerMode = () => {
  if (!isAdmin()) return;
  const pdfW = document.getElementById('pdfCanvasWrapper'), otherW = document.getElementById('otherOriginalWrapper'), rawW = document.getElementById('rawTextWrapper'), btn = document.getElementById('switchModeBtn');
  state.isRawTextMode = !state.isRawTextMode;
  const zoomLbl = document.getElementById('pdfZoomLabel');
  const fType = (state.activeViewerFileItem?.fileType || '').toUpperCase();

  if (state.isRawTextMode) {
    if (pdfW) { pdfW.classList.add('hidden'); pdfW.classList.remove('flex'); }
    if (otherW) otherW.classList.add('hidden'); 
    if (rawW) rawW.classList.remove('hidden');
    if (btn) btn.textContent = "Trang Gốc";
    if (zoomLbl) zoomLbl.textContent = `${Math.round(state.activeDocZoom * 100)}%`;
    scrollToRawPageAnchor(pdfState.activePdfPage);
  } else {
    if (rawW) rawW.classList.add('hidden');
    if ((fType === 'PDF' && pdfState.activePdfInstance) || ((fType === 'PPTX' || fType === 'PPT') && activeParsedPptx)) {
      if (pdfW) { pdfW.classList.remove('hidden'); pdfW.classList.add('flex'); }
      if (zoomLbl) zoomLbl.textContent = `${Math.round((fType === 'PDF' ? pdfState.activePdfScale : state.activeDocZoom) * 100)}%`;
      const curSlot = document.getElementById(`pdf-page-slot-${pdfState.activePdfPage}`);
      const viewerScrollEl = document.getElementById('viewerScrollContainer');
      if (curSlot && viewerScrollEl) {
        viewerScrollEl.style.scrollBehavior = 'auto';
        viewerScrollEl.scrollTop = Math.max(0, curSlot.offsetTop - 16);
      }
      setTimeout(() => redrawAllVisibleDrawings(), 80);
    } else {
      if (otherW) otherW.classList.remove('hidden');
      if (zoomLbl) zoomLbl.textContent = `${Math.round(state.activeDocZoom * 100)}%`;
      setTimeout(() => redrawAllVisibleDrawings(), 80);
    }
    if (btn) btn.textContent = "Văn bản";
  }
  updateWatermarkButtonUI();
};
