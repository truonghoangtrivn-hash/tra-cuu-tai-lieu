// ========================================================
// FILE: js/viewer.js
// BƯỚC 6: TRÌNH XEM TÀI LIỆU GỐC ĐA NĂNG & SỬA TEXT SONG SONG
// Hỗ trợ xem PDF, Word, Excel, Ảnh; chế độ OCR song song và xuất/nạp .txt
// ========================================================

import { 
  db, fileChunksColRef, getDocs, query, where, updateDoc, doc, 
  binaryCache, pdfDocumentCache, base64DataUrlToUint8Array, 
  safeGetLocal, safeSetLocal, cleanAndNormalizeVietnameseText, 
  escapeHtml, PROXIMITY_CLOSE_WORDS 
} from "./firebase-config.js";

import { state, isAdmin, revokeViewerBlobUrls } from "./state.js";
import { renderFolderTree, getFileBadgeMini } from "./folder-tree.js";

import { 
  parseSearchBoxQuery, findBestProximityCluster, computeProximityPageScore, 
  findTermOccurrencesInPage, highlightBothKeywordsInPlainText, 
  highlightDomElementNodes 
} from "./search-engine.js";

import { 
  pdfState, computeOptimalInitialPdfScale, buildContinuousPdfPagesLayout, 
  renderSinglePdfPageSlot, cleanupContinuousPdfObserver, 
  applyLivePdfSlotsScale, scheduleSharpPdfReRenderAtCurrentScale 
} from "./pdf-engine.js";

// 1. Tải dữ liệu nhị phân của tệp đính kèm từ bộ nhớ đệm hoặc đám mây
export async function fetchAttachedFileBinary(docItem, fileId, onProgress) {
  const gId = docItem.docGroupId || docItem.id;
  const cacheKey = `${gId}_${fileId || 'main'}`;
  if (binaryCache.has(cacheKey)) return binaryCache.get(cacheKey);
  if (binaryCache.has(gId)) return binaryCache.get(gId);

  const targetFile = (docItem.filesList || []).find(f => f.fileId === fileId);
  if (targetFile && targetFile.fileData) {
    const decoded = base64DataUrlToUint8Array(targetFile.fileData);
    binaryCache.set(cacheKey, decoded); 
    return decoded;
  }

  if (docItem.fileData) {
    const decoded = base64DataUrlToUint8Array(docItem.fileData);
    binaryCache.set(cacheKey, decoded); 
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

  const fullBase64 = snap.docs.map(d => d.data()).sort((a, b) => a.chunkIndex - b.chunkIndex).map(c => c.data).join("");
  const decoded = base64DataUrlToUint8Array(fullBase64);
  binaryCache.set(cacheKey, decoded);
  return decoded;
}

// 2. Tải về máy hoặc mở trực tiếp tệp đính kèm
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
    const blobUrl = URL.createObjectURL(new Blob([decoded.bytes], { type: decoded.mime }));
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

// 3. Mở Trình đọc tài liệu (Viewer) tại vị trí trang chính xác
window.openOriginalAtPage = async (docId, targetPageNum = 1, targetFileId = null) => {
  const item = state.allDocuments.find(x => x.id === docId || x.docGroupId === docId); 
  if (!item) return;
  state.selectedDocIdInTree = item.id;
  renderFolderTree();
  
  state.activeViewerDoc = item;
  pdfState.activeViewerDoc = item;

  const searchInput1 = document.getElementById('searchInput1');
  const searchInput2 = document.getElementById('searchInput2');
  pdfState.activeKw1 = searchInput1 ? searchInput1.value.trim() : "";
  pdfState.activeKw2 = searchInput2 ? searchInput2.value.trim() : "";
  state.isRawTextMode = false;
  state.pendingAutoMarkReviewedOnSave = false;

  try {
    safeSetLocal('viewer_last_state', JSON.stringify({ docId: item.id, targetPageNum, targetFileId }));
    window.location.hash = `#doc=${item.id}&page=${targetPageNum || 1}&file=${targetFileId || ''}`;
  } catch (e) {}

  const modal = document.getElementById('originalViewerModal');
  if (modal) {
    modal.classList.remove('hidden'); 
    modal.classList.add('flex');
  }

  const vTitle = document.getElementById('viewerTitle');
  if (vTitle) {
    vTitle.textContent = item.title;
    vTitle.title = item.title;
  }

  if (window.updateViewerNotesCountBadge) window.updateViewerNotesCountBadge();
  renderViewerAttachedFilesTabs(item, targetFileId);

  const files = item.filesList || [];
  let selectedFile = null;
  if (targetFileId) selectedFile = files.find(f => f.fileId === targetFileId);
  if (!selectedFile && files.length > 0) selectedFile = files[0];

  pdfState.activeViewerFileItem = selectedFile;
  await loadAndDisplayViewerFile(selectedFile, targetPageNum);
};

// 4. Thanh chuyển đổi các tệp đính kèm trong bài đăng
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
  renderViewerAttachedFilesTabs(state.activeViewerDoc, fileId);
  await loadAndDisplayViewerFile(fileObj, 1);
};

// 5. Hộp Ghi chú nhỏ trong suốt ở góc màn hình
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

// 6. Xử lý tải và dựng nội dung tài liệu lên giao diện
export async function loadAndDisplayViewerFile(fileObj, targetPageNum = 1) {
  cleanupContinuousPdfObserver();
  revokeViewerBlobUrls();

  state.activeViewerFileItem = fileObj;
  pdfState.activeViewerFileItem = fileObj;
  pdfState.activePdfPage = targetPageNum || 1;
  pdfState.activeViewerRotation = 0;
  state.activeDocZoom = 1.0;
  state.isRawTextMode = false;

  const pdfControls = document.getElementById('pdfControls'), matchedPagesBar = document.getElementById('matchedPagesBar');
  const viewerLoading = document.getElementById('viewerLoading'), viewerLoadingText = document.getElementById('viewerLoadingText');
  const pdfCanvasWrapper = document.getElementById('pdfCanvasWrapper'), otherOriginalWrapper = document.getElementById('otherOriginalWrapper');
  const rawTextWrapper = document.getElementById('rawTextWrapper'), sideBySideBtn = document.getElementById('sideBySideBtn'), switchModeBtn = document.getElementById('switchModeBtn');
  const activeFileMetaBadge = document.getElementById('activeFileMetaBadge');

  if (otherOriginalWrapper) { otherOriginalWrapper.style.transform = ''; otherOriginalWrapper.style.zoom = 1; }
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

  // Tự động kiểm tra và bật Ghi chú nổi ở góc nếu có văn bản trực tiếp
  const noteBox = document.getElementById('floatingNoteBox');
  const noteBtn = document.getElementById('floatingNoteBtn');
  const noteContent = document.getElementById('floatingNoteContent');
  const directNotePage = (state.activeViewerDoc?.indexedPages || []).find(p => p.isNote);

  if (directNotePage && directNotePage.rawText && directNotePage.rawText.trim()) {
    const highlightedNote = highlightBothKeywordsInPlainText(directNotePage.rawText.trim(), pdfState.activeKw1, pdfState.activeKw2, true);
    if (noteContent) noteContent.innerHTML = highlightedNote;
    const isMinimized = safeGetLocal('floating_note_minimized') === 'true';
    if (isMinimized) {
      if (noteBox) noteBox.classList.add('hidden');
      if (noteBtn) noteBtn.classList.remove('hidden');
    } else {
      if (noteBox) noteBox.classList.remove('hidden');
      if (noteBtn) noteBtn.classList.add('hidden');
    }
  } else {
    if (noteBox) noteBox.classList.add('hidden');
    if (noteBtn) noteBtn.classList.add('hidden');
  }

  if (isAdmin()) {
    if (sideBySideBtn) sideBySideBtn.classList.remove('hidden'); 
    if (switchModeBtn) switchModeBtn.classList.remove('hidden');
    const revCb = document.getElementById('sideEditorReviewedCheckbox'); 
    if (revCb) revCb.checked = Boolean(state.activeViewerDoc.textReviewed);
    if (state.isSideBySideOpen) {
      updateSideEditorModeButtonsUI();
      if (state.sideEditorMode === 'full') syncSideBySideTextareaWithFullDoc(); 
      else syncSideBySideTextareaWithCurrentPage();
    }
  } else {
    if (sideBySideBtn) sideBySideBtn.classList.add('hidden'); 
    if (switchModeBtn) switchModeBtn.classList.add('hidden'); 
    state.isSideBySideOpen = false;
    const sidePane = document.getElementById('sideBySideEditorPane');
    if (sidePane) { sidePane.classList.add('hidden'); sidePane.classList.remove('flex'); }
  }

  if (pdfControls) { pdfControls.classList.remove('hidden'); pdfControls.classList.add('flex'); }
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
      if (viewerLoadingText) viewerLoadingText.textContent = msg; 
    });

    if (!decoded) {
      if (viewerLoading) viewerLoading.classList.add('hidden'); 
      if (rawTextWrapper) rawTextWrapper.classList.remove('hidden');
      state.isRawTextMode = true; 
      if (switchModeBtn) switchModeBtn.textContent = "Trang Gốc"; 
      scrollToRawPageAnchor(targetPageNum);
      return;
    }

    if (currentFileType === 'PDF') {
      if (viewerLoadingText) viewerLoadingText.textContent = `Đang hiển thị tệp PDF Trang ${targetPageNum}...`;
      const cacheKey = `${state.activeViewerDoc.docGroupId || state.activeViewerDoc.id}_${fileObj.fileId}`;
      if (!pdfDocumentCache.has(cacheKey)) {
        const loadedPdf = await window.pdfjsLib.getDocument({ data: decoded.bytes.slice(0) }).promise;
        pdfDocumentCache.set(cacheKey, loadedPdf);
      }
      pdfState.activePdfInstance = pdfDocumentCache.get(cacheKey);
      pdfState.activePdfScale = await computeOptimalInitialPdfScale(pdfState.activePdfInstance, 0);

      if (viewerLoading) viewerLoading.classList.add('hidden'); 
      if (pdfCanvasWrapper) {
        pdfCanvasWrapper.classList.remove('hidden'); 
        pdfCanvasWrapper.classList.add('flex');
      }
      await buildContinuousPdfPagesLayout(targetPageNum || 1, true);
    } else if (currentFileType === 'DOCX') {
      if (viewerLoadingText) viewerLoadingText.textContent = "Đang dựng tài liệu Word...";
      if (otherOriginalWrapper && window.mammoth) {
        otherOriginalWrapper.innerHTML = (await window.mammoth.convertToHtml({ arrayBuffer: decoded.bytes.buffer.slice(0) })).value;
        highlightDomElementNodes(otherOriginalWrapper, pdfState.activeKw1, pdfState.activeKw2);
        if (viewerLoading) viewerLoading.classList.add('hidden'); 
        otherOriginalWrapper.classList.remove('hidden');
        setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }); }, 120);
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
        setTimeout(() => { const m = otherOriginalWrapper.querySelector('mark'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }); }, 120);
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
  }
}

// 7. Đồng bộ vị trí trang đang xem và các nút gợi ý khớp
pdfState.onPageChangeCallback = (newPageNum) => {
  document.querySelectorAll('.page-chip-btn').forEach(btn => {
    const isCurrent = parseInt(btn.dataset.page, 10) === newPageNum && (!btn.dataset.filename || btn.dataset.filename === state.activeViewerFileItem?.fileName);
    const isDistant = btn.dataset.distant === "1";
    btn.className = isCurrent 
      ? "page-chip-btn bg-amber-400 text-slate-950 font-extrabold px-2 sm:px-2.5 py-0.5 rounded text-[11px] sm:text-xs shadow shrink-0 cursor-pointer" 
      : `page-chip-btn ${isDistant ? 'bg-slate-900 text-slate-400 border-slate-800' : 'bg-slate-800 text-slate-200 border-slate-700'} hover:bg-slate-700 border px-2 sm:px-2.5 py-0.5 rounded text-[11px] sm:text-xs shrink-0 cursor-pointer`;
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

  // Tự động nhảy nội dung trang bên cửa sổ sửa OCR song song nếu đang mở
  if (state.isSideBySideOpen && state.sideEditorMode === 'page') {
    syncSideBySideTextareaWithCurrentPage();
  }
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
            isCloseMatch: cl.gapWords <= PROXIMITY_CLOSE_WORDS || allTerms.length <= 1, gapWords: cl.gapWords
          });
        }
      }
    });
    scored.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
    state.activeRankedMatchedPages = scored;
  }

  if (state.activeRankedMatchedPages.length === 0) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');

  list.innerHTML = state.activeRankedMatchedPages.map((rp, idx) => {
    const isCurrent = rp.pageNum === activePage && (!rp.pageObj?.fileName || rp.pageObj.fileName === state.activeViewerFileItem?.fileName);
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
  if (targetFileId && state.activeViewerFileItem?.fileId !== targetFileId) {
    await window.switchViewerAttachedFile(targetFileId);
  }
  await window.goToPdfPage(pageNum);
};

export function populateRawTextViewWithPageAnchors(item, kw1, kw2) {
  const rawTextWrapper = document.getElementById('rawTextWrapper');
  if (!rawTextWrapper || !item) return;
  let fullHtml = "";
  (item.indexedPages || []).forEach(p => {
    const tagLabel = p.displayLabel || p.pageLabel;
    fullHtml += `<div id="raw-page-${p.pageNum}" class="mb-8 pb-6 border-b border-slate-200 last:border-b-0"><div class="bg-slate-800 text-amber-300 font-bold px-3 py-1 rounded-md mb-3 inline-block text-xs shadow-sm">${escapeHtml(tagLabel)}</div><div class="text-slate-800 leading-relaxed">${highlightBothKeywordsInPlainText(p.rawText, kw1, kw2, true)}</div></div>`;
  });
  rawTextWrapper.innerHTML = fullHtml;
}

export function scrollToRawPageAnchor(pageNum) {
  setTimeout(() => {
    const wrapper = document.getElementById('rawTextWrapper'), pageDiv = document.getElementById(`raw-page-${pageNum}`);
    if (pageDiv) { 
      const m = pageDiv.querySelector('mark'); 
      if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center' }); 
      else pageDiv.scrollIntoView({ behavior: 'smooth', block: 'start' }); 
    } else if (wrapper) { 
      const m = wrapper.querySelector('mark'); 
      if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center' }); 
    }
  }, 100);
}

// 8. Chuyển trang PDF & Phóng to/Thu nhỏ
window.goToPdfPage = async (val) => {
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

  if (!state.isRawTextMode && pdfState.activePdfInstance) {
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

  if (window.closeSelectionToolbar) window.closeSelectionToolbar();
  if (window.toggleDrawingMode) window.toggleDrawingMode(false);

  try {
    safeSetLocal('viewer_last_state', '');
    history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch (e) {}
};

function applyNonPdfZoomAndRotation() {
  const ow = document.getElementById('otherOriginalWrapper'), rw = document.getElementById('rawTextWrapper');
  if (ow) ow.style.zoom = state.activeDocZoom; 
  if (rw) rw.style.zoom = state.activeDocZoom;
  const zoomLbl = document.getElementById('pdfZoomLabel');
  if (zoomLbl) zoomLbl.textContent = `${Math.round(state.activeDocZoom * 100)}%`;
}

window.zoomPdf = async (delta) => {
  if ((state.activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    const oldScale = pdfState.activePdfScale, newScale = Math.max(0.35, Math.min(3.5, Number((oldScale + delta).toFixed(2))));
    if (newScale === oldScale) return;
    pdfState.activePdfScale = newScale;
    applyLivePdfSlotsScale(newScale);
    scheduleSharpPdfReRenderAtCurrentScale();
  } else {
    state.activeDocZoom = Math.max(0.5, Math.min(3.0, Number((state.activeDocZoom + delta).toFixed(2))));
    applyNonPdfZoomAndRotation();
  }
};

window.resetViewerZoom = async () => {
  if ((state.activeViewerFileItem?.fileType || "").toUpperCase() === 'PDF' && pdfState.activePdfInstance && !state.isRawTextMode) {
    pdfState.activePdfScale = await computeOptimalInitialPdfScale(pdfState.activePdfInstance, 0);
    applyLivePdfSlotsScale(pdfState.activePdfScale);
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
      if (curSlot) curSlot.scrollIntoView({ behavior: 'auto', block: 'start' });
    } else {
      if (otherW) otherW.classList.remove('hidden');
      if (zoomLbl) zoomLbl.textContent = `${Math.round(state.activeDocZoom * 100)}%`;
    }
    if (btn) btn.textContent = "Văn bản";
  }
};

// 9. Cửa sổ Chỉnh sửa OCR Song song (Side-by-side Editor)
export function updateSideEditorModeButtonsUI() {
  const btnPage = document.getElementById('btnEditModePage');
  const btnFull = document.getElementById('btnEditModeFull');
  if (!btnPage || !btnFull) return;
  if (state.sideEditorMode === 'page') {
    btnPage.className = "px-2.5 py-1 rounded-md text-[11px] font-extrabold bg-amber-400 text-slate-950 transition cursor-pointer";
    btnFull.className = "px-2.5 py-1 rounded-md text-[11px] font-semibold text-slate-300 hover:text-white transition cursor-pointer";
  } else {
    btnFull.className = "px-2.5 py-1 rounded-md text-[11px] font-extrabold bg-amber-400 text-slate-950 transition cursor-pointer";
    btnPage.className = "px-2.5 py-1 rounded-md text-[11px] font-semibold text-slate-300 hover:text-white transition cursor-pointer";
  }
}

export function syncSideBySideTextareaWithCurrentPage() {
  const ta = document.getElementById('sideBySideTextarea');
  const label = document.getElementById('sideEditorPageLabel');
  if (!ta || !state.activeViewerDoc) return;

  const curPage = pdfState.activePdfPage || 1;
  const pObj = (state.activeViewerDoc.indexedPages || []).find(p => p.pageNum === curPage && (!state.activeViewerFileItem || p.fileName === state.activeViewerFileItem.fileName)) 
    || (state.activeViewerDoc.indexedPages || [])[curPage - 1] 
    || { rawText: "" };

  state.lastLoadedSidePageNum = curPage;
  state.lastLoadedSidePageText = pObj.rawText || "";
  ta.value = state.lastLoadedSidePageText;
  if (label) label.textContent = `Văn bản OCR — Trang ${curPage}`;
}

export function syncSideBySideTextareaWithFullDoc() {
  const ta = document.getElementById('sideBySideTextarea');
  const label = document.getElementById('sideEditorPageLabel');
  if (!ta || !state.activeViewerDoc) return;
  ta.value = state.activeViewerDoc.content || "";
  if (label) label.textContent = `Văn bản Toàn bộ bài đăng`;
}

window.toggleSideBySideEditor = () => {
  if (!isAdmin()) return;
  const pane = document.getElementById('sideBySideEditorPane');
  if (!pane) return;
  state.isSideBySideOpen = !state.isSideBySideOpen;

  if (state.isSideBySideOpen) {
    pane.classList.remove('hidden'); 
    pane.classList.add('flex');
    updateSideEditorModeButtonsUI();
    if (state.sideEditorMode === 'full') syncSideBySideTextareaWithFullDoc(); 
    else syncSideBySideTextareaWithCurrentPage();
  } else {
    pane.classList.add('hidden'); 
    pane.classList.remove('flex');
  }
};

window.setSideEditorMode = (mode = 'page') => {
  state.sideEditorMode = mode;
  updateSideEditorModeButtonsUI();
  if (mode === 'full') syncSideBySideTextareaWithFullDoc(); 
  else syncSideBySideTextareaWithCurrentPage();
};

window.saveCurrentPageOcrTextEdit = async () => {
  if (!isAdmin() || !state.activeViewerDoc) return;
  const ta = document.getElementById('sideBySideTextarea');
  const btn = document.getElementById('savePageOcrEditBtn');
  if (!ta || !btn) return;

  const edited = ta.value.trim();
  btn.disabled = true;
  btn.textContent = "Đang lưu...";

  try {
    if (state.sideEditorMode === 'full') {
      state.activeViewerDoc.content = cleanAndNormalizeVietnameseText(edited);
    } else {
      const curPage = state.lastLoadedSidePageNum || pdfState.activePdfPage || 1;
      const pages = state.activeViewerDoc.indexedPages || [];
      const targetP = pages.find(p => p.pageNum === curPage && (!state.activeViewerFileItem || p.fileName === state.activeViewerFileItem.fileName)) || pages[curPage - 1];
      if (targetP) {
        targetP.rawText = edited;
      }
      state.activeViewerDoc.content = pages.map(p => `[${p.displayLabel || ('Trang ' + p.pageNum)}]\n${p.rawText.trim()}`).join('\n\n');
    }

    const nowStr = new Date().toLocaleString('vi-VN');
    for (const docId of (state.activeViewerDoc.allDocIds || [state.activeViewerDoc.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", docId), {
        content: state.activeViewerDoc.content,
        textReviewed: true,
        textReviewedAt: nowStr
      });
    }

    state.activeViewerDoc.textReviewed = true;
    state.activeViewerDoc.textReviewedAt = nowStr;
    const revCb = document.getElementById('sideEditorReviewedCheckbox');
    if (revCb) revCb.checked = true;

    btn.textContent = "✅ Đã lưu!";
    setTimeout(() => { btn.textContent = "💾 Lưu sửa"; btn.disabled = false; }, 1200);
    if (window.loadDocuments) await window.loadDocuments();
  } catch (err) {
    alert("Lỗi khi lưu văn bản: " + err.message);
    btn.textContent = "💾 Lưu sửa";
    btn.disabled = false;
  }
};

window.toggleDocTextReviewed = async (docId, isReviewed) => {
  if (!isAdmin() || !state.activeViewerDoc) return;
  try {
    const nowStr = isReviewed ? new Date().toLocaleString('vi-VN') : null;
    for (const idItem of (state.activeViewerDoc.allDocIds || [state.activeViewerDoc.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", idItem), {
        textReviewed: isReviewed,
        textReviewedAt: nowStr
      });
    }
    state.activeViewerDoc.textReviewed = isReviewed;
    state.activeViewerDoc.textReviewedAt = nowStr;
    if (window.loadDocuments) await window.loadDocuments();
  } catch (e) {
    alert("Lỗi cập nhật trạng thái: " + e.message);
  }
};

window.exportActiveDocTextFile = () => {
  if (!state.activeViewerDoc) return;
  const content = state.activeViewerDoc.content || "";
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${state.activeViewerDoc.title || 'van_ban'}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

window.triggerSideEditorTxtImport = () => {
  if (!isAdmin()) return;
  const inp = document.getElementById('sideEditorTxtInput');
  if (inp) { inp.value = ""; inp.click(); }
};

const sideTxtInp = document.getElementById('sideEditorTxtInput');
if (sideTxtInp) {
  sideTxtInp.addEventListener('change', async (e) => {
    if (!isAdmin()) return;
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = cleanAndNormalizeVietnameseText(await file.text()).trim();
      const ta = document.getElementById('sideBySideTextarea');
      if (ta) ta.value = text;
    } catch (err) {
      alert("Lỗi khi nạp file .txt: " + err.message);
    } finally {
      e.target.value = "";
    }
  });
}
