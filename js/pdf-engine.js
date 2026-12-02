// ==========================================
// ĐỘNG CƠ DỰNG PDF & XỬ LÝ OCR (PDF ENGINE)
// ==========================================
import { 
  convertLegacyVietnameseEncoding, cleanAndNormalizeVietnameseText, 
  toVietnameseLowerNFC, removeAccents, escapeRegExp 
} from "./config.js";
import { parseSearchBoxQuery, findBestProximityCluster, buildPhraseMatcher } from "./search-engine.js";

// 1. Quản lý trạng thái PDF tập trung
export const pdfState = {
  activePdfInstance: null,
  activePdfPage: 1,
  activePdfScale: 1.35,
  activeViewerRotation: 0,
  activeKw1: "",
  activeKw2: "",
  activeViewerDoc: null,
  activeViewerFileItem: null,
  pdfUnitWidth: 595,
  pdfUnitHeight: 842,
  isProgrammaticScrolling: false,
  cachedPdfSlotElements: [],
  pdfRenderedPagesSet: new Set(),
  pdfActiveRenderTasks: new Map(),
  pdfIntersectionObserver: null,
  onPageChangeCallback: null
};

const hlMeasureCanvas = document.createElement('canvas');
const hlMeasureCtx = hlMeasureCanvas.getContext('2d');

// 2. Tính toán tỷ lệ hiển thị tối ưu theo kích thước màn hình
export async function computeOptimalInitialPdfScale(pdfInstance, rotationDeg = 0) {
  const viewerScrollEl = document.getElementById('viewerScrollContainer');
  try {
    const page1 = await pdfInstance.getPage(1);
    const unitVp = page1.getViewport({ scale: 1.0, rotation: ((page1.rotate || 0) + rotationDeg) % 360 });
    pdfState.pdfUnitWidth = unitVp.width;
    pdfState.pdfUnitHeight = unitVp.height;
    if (window.innerWidth >= 768) return 1.35;
    const containerW = Math.max(280, (viewerScrollEl?.clientWidth || window.innerWidth) - 12);
    return Math.max(0.45, Math.min(1.35, Number((containerW / Math.max(1, unitVp.width)).toFixed(2))));
  } catch (e) {
    return window.innerWidth >= 768 ? 1.35 : 0.66;
  }
}

export function getHiDpiCanvasSupersampleRatio(cssScale) {
  const dpr = window.devicePixelRatio || 1;
  return window.innerWidth < 768 
    ? Math.min(3.5, Math.max(2.0, Math.max(dpr, 2.25 / Math.max(0.4, cssScale)))) 
    : Math.min(2.25, Math.max(1.5, dpr));
}

// 3. Dọn dẹp tiến trình vẽ PDF cũ
export function cleanupContinuousPdfObserver() {
  if (pdfState.pdfIntersectionObserver) {
    pdfState.pdfIntersectionObserver.disconnect();
    pdfState.pdfIntersectionObserver = null;
  }
  for (const task of pdfState.pdfActiveRenderTasks.values()) {
    try { task.cancel(); } catch (e) {}
  }
  pdfState.pdfActiveRenderTasks.clear();
  pdfState.pdfRenderedPagesSet.clear();
  pdfState.cachedPdfSlotElements = [];
}

// 4. Cập nhật chỉ số trang đang xem
export function updateActivePageIndicators(newPageNum) {
  if (!pdfState.activePdfInstance) return;
  const clamped = Math.max(1, Math.min(newPageNum, pdfState.activePdfInstance.numPages));
  const changed = (pdfState.activePdfPage !== clamped);
  pdfState.activePdfPage = clamped;

  if (pdfState.onPageChangeCallback) {
    pdfState.onPageChangeCallback(clamped, changed);
  }
}

// 5. Khởi tạo khung hiển thị cuộn liên tục cho các trang PDF
export async function buildContinuousPdfPagesLayout(initialPageNum = 1, scrollToHighlight = true) {
  if (!pdfState.activePdfInstance) return;
  cleanupContinuousPdfObserver();

  const wrapper = document.getElementById('pdfCanvasWrapper');
  const viewerScrollEl = document.getElementById('viewerScrollContainer');
  wrapper.innerHTML = "";
  document.getElementById('pdfZoomLabel').textContent = `${Math.round(pdfState.activePdfScale * 100)}%`;

  const numPages = pdfState.activePdfInstance.numPages;
  const firstPage = await pdfState.activePdfInstance.getPage(1);
  const unitVp = firstPage.getViewport({ scale: 1.0, rotation: ((firstPage.rotate || 0) + pdfState.activeViewerRotation) % 360 });
  pdfState.pdfUnitWidth = unitVp.width;
  pdfState.pdfUnitHeight = unitVp.height;

  const perPageUnitSizes = new Array(numPages + 1).fill(null);
  perPageUnitSizes[1] = { w: pdfState.pdfUnitWidth, h: pdfState.pdfUnitHeight };

  if (numPages <= 50) {
    for (let p = 2; p <= numPages; p++) {
      try {
        const pg = await pdfState.activePdfInstance.getPage(p);
        const vp = pg.getViewport({ scale: 1.0, rotation: ((pg.rotate || 0) + pdfState.activeViewerRotation) % 360 });
        perPageUnitSizes[p] = { w: vp.width, h: vp.height };
      } catch (e) {}
    }
  }

  const frag = document.createDocumentFragment();
  const slotList = [];

  for (let p = 1; p <= numPages; p++) {
    const uSize = perPageUnitSizes[p] || { w: pdfState.pdfUnitWidth, h: pdfState.pdfUnitHeight };
    const slot = document.createElement('div');
    slot.id = `pdf-page-slot-${p}`;
    slot.dataset.pageNum = String(p);
    slot.dataset.unitW = String(uSize.w);
    slot.dataset.unitH = String(uSize.h);
    slot.dataset.rendered = "false";
    slot.dataset.renderedScale = String(pdfState.activePdfScale);
    slot.className = "pdf-page-slot relative shadow-2xl bg-white border border-slate-300 mx-auto shrink-0 select-text";
    slot.style.width = `${Math.round(uSize.w * pdfState.activePdfScale)}px`;
    slot.style.height = `${Math.round(uSize.h * pdfState.activePdfScale)}px`;
    slot.innerHTML = `
      <div class="pdf-page-placeholder absolute inset-0 flex items-center justify-center text-xs font-semibold text-slate-400 select-none">Trang ${p} / ${numPages}</div>
      <canvas class="pdf-page-canvas block relative z-[1]"></canvas>
      <div class="pdf-page-overlay absolute inset-0 overflow-hidden z-[10]"></div>
      <div class="bg-slate-900/75 text-amber-300 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded shadow pointer-events-none absolute bottom-2 right-2 z-[15]">Trang ${p} / ${numPages}</div>`;
    frag.appendChild(slot);
    slotList.push(slot);
  }

  wrapper.appendChild(frag);
  pdfState.cachedPdfSlotElements = slotList;

  const targetPage = Math.max(1, Math.min(initialPageNum || 1, numPages));
  pdfState.activePdfPage = targetPage;
  updateActivePageIndicators(targetPage);

  const targetSlot = document.getElementById(`pdf-page-slot-${targetPage}`);
  if (targetSlot && viewerScrollEl) {
    pdfState.isProgrammaticScrolling = true;
    viewerScrollEl.scrollTop = Math.max(0, targetSlot.offsetTop - 15);
    setTimeout(() => { pdfState.isProgrammaticScrolling = false; }, 800);
  }

  await renderSinglePdfPageSlot(targetPage, scrollToHighlight);

  pdfState.pdfIntersectionObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      const pNum = parseInt(entry.target.dataset.pageNum, 10);
      if (entry.isIntersecting && !isNaN(pNum)) renderSinglePdfPageSlot(pNum, false);
    });
  }, { root: viewerScrollEl, rootMargin: "900px 0px 900px 0px", threshold: 0.01 });

  pdfState.cachedPdfSlotElements.forEach(slotEl => pdfState.pdfIntersectionObserver.observe(slotEl));
}

// 6. Vẽ trang PDF, highlight tự động và kích hoạt lớp chọn chữ TextLayer
export async function renderSinglePdfPageSlot(pageNum, autoScrollToBestCluster = false) {
  if (!pdfState.activePdfInstance) return;
  const slotEl = document.getElementById(`pdf-page-slot-${pageNum}`);
  if (!slotEl) return;

  if (slotEl.dataset.rendered === "true") {
    if (autoScrollToBestCluster) {
      const bestEl = slotEl.querySelector('[data-best-cluster="1"]') || slotEl.querySelector('.pdf-hl-box-kw1, .pdf-hl-box-kw2');
      if (bestEl) setTimeout(() => bestEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }), 60);
    }
    return;
  }
  if (slotEl.dataset.rendering === "true") {
    if (autoScrollToBestCluster) slotEl.dataset.pendingScrollHl = "true";
    return;
  }

  slotEl.dataset.rendering = "true";
  const renderScaleSnapshot = pdfState.activePdfScale;
  const viewerScrollEl = document.getElementById('viewerScrollContainer');

  try {
    const page = await pdfState.activePdfInstance.getPage(pageNum);
    const rotDeg = ((page.rotate || 0) + pdfState.activeViewerRotation) % 360;
    const unitVp = page.getViewport({ scale: 1.0, rotation: rotDeg });
    slotEl.dataset.unitW = String(unitVp.width);
    slotEl.dataset.unitH = String(unitVp.height);

    const cssViewport = page.getViewport({ scale: renderScaleSnapshot, rotation: rotDeg });
    const hiDpiRatio = getHiDpiCanvasSupersampleRatio(renderScaleSnapshot);
    const renderViewport = page.getViewport({ scale: renderScaleSnapshot * hiDpiRatio, rotation: rotDeg });

    const offCanvas = document.createElement('canvas');
    offCanvas.width = Math.round(renderViewport.width);
    offCanvas.height = Math.round(renderViewport.height);

    const renderTask = page.render({ canvasContext: offCanvas.getContext('2d'), viewport: renderViewport });
    pdfState.pdfActiveRenderTasks.set(pageNum, renderTask);
    await renderTask.promise;
    pdfState.pdfActiveRenderTasks.delete(pageNum);

    const canvas = slotEl.querySelector('.pdf-page-canvas');
    const overlayDiv = slotEl.querySelector('.pdf-page-overlay');
    const placeholder = slotEl.querySelector('.pdf-page-placeholder');

    const cssW = Math.round(cssViewport.width);
    const cssH = Math.round(cssViewport.height);
    const displayW = Math.round(unitVp.width * pdfState.activePdfScale);
    const displayH = Math.round(unitVp.height * pdfState.activePdfScale);

    const oldSlotHeight = slotEl.offsetHeight;
    const cRectBefore = viewerScrollEl.getBoundingClientRect();
    const slotRectBefore = slotEl.getBoundingClientRect();
    if (slotRectBefore.bottom <= cRectBefore.top + 2 && Math.abs(displayH - oldSlotHeight) > 1) {
      viewerScrollEl.scrollTop += (displayH - oldSlotHeight);
    }

    slotEl.style.width = `${displayW}px`;
    slotEl.style.height = `${displayH}px`;
    canvas.width = offCanvas.width;
    canvas.height = offCanvas.height;
    canvas.style.width = `${displayW}px`;
    canvas.style.height = `${displayH}px`;
    canvas.getContext('2d').drawImage(offCanvas, 0, 0);
    offCanvas.width = 0;
    offCanvas.height = 0;

    overlayDiv.style.width = `${cssW}px`;
    overlayDiv.style.height = `${cssH}px`;
    overlayDiv.style.transformOrigin = '0 0';
    overlayDiv.style.transform = `scale(${pdfState.activePdfScale / renderScaleSnapshot})`;
    overlayDiv.innerHTML = "";

    if (placeholder) placeholder.classList.add('hidden');
    slotEl.dataset.rendered = "true";
    slotEl.dataset.rendering = "false";
    slotEl.dataset.renderedScale = String(renderScaleSnapshot);
    pdfState.pdfRenderedPagesSet.add(pageNum);

    const textContent = await page.getTextContent();
    const items = textContent.items || [];
    const textStyles = textContent.styles || {};
    let fullPageNFC = "", fullPageASCII = "", lastXEnd = null, lastY = null;
    const nfcCharToItemMap = [], asciiCharToItemMap = [], decodedItemStrings = new Array(items.length).fill("");

    // Tạo lớp TextLayer vô hình cho phép quét chọn chữ bằng chuột/ngón tay
    const textLayerDiv = document.createElement('div');
    textLayerDiv.className = 'pdf-text-layer';
    textLayerDiv.dataset.page = String(pageNum);

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const rawDecoded = convertLegacyVietnameseEncoding(it.str || "").normalize('NFC');
      decodedItemStrings[i] = rawDecoded;
      if (!rawDecoded) continue;

      const x = it.transform ? it.transform[4] : null;
      const y = it.transform ? it.transform[5] : null;
      const fontH = it.transform ? Math.max(6, Math.hypot(it.transform[2], it.transform[3])) : 10;

      if ((lastY !== null && y !== null && Math.abs(y - lastY) > fontH * 0.65) || (lastXEnd !== null && x !== null && (x - lastXEnd) > fontH * 0.22)) {
        if (!fullPageNFC.endsWith(" ")) { fullPageNFC += " "; nfcCharToItemMap.push({ itemIdx: i, charIdx: 0, itemLen: 1, isVirtualSpace: true }); }
        if (!fullPageASCII.endsWith(" ")) { fullPageASCII += " "; asciiCharToItemMap.push({ itemIdx: i, charIdx: 0, itemLen: 1, isVirtualSpace: true }); }
      }

      const itemLen = Math.max(1, rawDecoded.length);
      for (let c = 0; c < rawDecoded.length; c++) {
        const ch = rawDecoded[c], chNFC = toVietnameseLowerNFC(ch), chASCII = removeAccents(ch);
        for (let k = 0; k < chNFC.length; k++) { fullPageNFC += chNFC[k]; nfcCharToItemMap.push({ itemIdx: i, charIdx: c, itemLen }); }
        for (let k = 0; k < chASCII.length; k++) { fullPageASCII += chASCII[k]; asciiCharToItemMap.push({ itemIdx: i, charIdx: c, itemLen }); }
      }
      if (x !== null) lastXEnd = x + (it.width || (rawDecoded.length * fontH * 0.5));
      if (y !== null) lastY = y;

      // Đưa từng đoạn chữ vào lớp chọn chữ
      const tx = pdfjsLib.Util.transform(cssViewport.transform, it.transform);
      const span = document.createElement('span');
      span.textContent = rawDecoded;
      span.dataset.page = String(pageNum);
      span.style.left = `${tx[4]}px`;
      span.style.top = `${tx[5] - fontH * 0.86}px`;
      span.style.fontSize = `${fontH}px`;
      span.style.fontFamily = 'sans-serif';
      textLayerDiv.appendChild(span);
    }

    overlayDiv.appendChild(textLayerDiv);

    // 6.1. Vẽ các khung Highlight tìm kiếm tự động
    const q1 = parseSearchBoxQuery(pdfState.activeKw1);
    const q2 = parseSearchBoxQuery(pdfState.activeKw2);
    const pdfKws = [], seenPdfTerm = new Set();
    q1.terms.forEach(t => { if (!seenPdfTerm.has(t.key)) { seenPdfTerm.add(t.key); pdfKws.push({ matcher: t.matcher, boxNum: 1, boxClass: "pdf-hl-box-kw1" }); } });
    q2.terms.forEach(t => { if (!seenPdfTerm.has(t.key)) { seenPdfTerm.add(t.key); pdfKws.push({ matcher: t.matcher, boxNum: 2, boxClass: "pdf-hl-box-kw2" }); } });

    const termHitGroupsOnPage = [], allBoxesInfo = [], rectsByBox = { 1: [], 2: [] };
    let totalBoxesDrawn = 0, firstHighlightBoxEl = null;

    pdfKws.forEach(({ matcher, boxNum, boxClass }) => {
      let targetPageStr = matcher.isAccented ? fullPageNFC : fullPageASCII;
      let activeCharMap = matcher.isAccented ? nfcCharToItemMap : asciiCharToItemMap;
      let rx = new RegExp(matcher.regex.source, 'giu'), hitsForTerm = [];
      let match, safetyCount = 0;

      while ((match = rx.exec(targetPageStr)) !== null) {
        if (++safetyCount > 250) break;
        const matchStr = match[0], wordLen = matchStr.trim().split(/\s+/).length;
        if (wordLen > matcher.tokenCount + 2) {
          if (rx.lastIndex === match.index) rx.lastIndex++;
          continue;
        }
        const isExact = toVietnameseLowerNFC(matchStr.replace(/\s+/g, ' ')) === matcher.targetPhrase;
        const startIdx = match.index, endIdx = match.index + matchStr.length - 1;
        if (endIdx < startIdx) break;

        const itemSegments = new Map();
        for (let pos = startIdx; pos <= endIdx; pos++) {
          const mapInfo = activeCharMap[pos];
          if (!mapInfo || mapInfo.isVirtualSpace) continue;
          if (!itemSegments.has(mapInfo.itemIdx)) {
            itemSegments.set(mapInfo.itemIdx, { minChar: mapInfo.charIdx, maxChar: mapInfo.charIdx, itemLen: mapInfo.itemLen });
          } else {
            const seg = itemSegments.get(mapInfo.itemIdx);
            seg.minChar = Math.min(seg.minChar, mapInfo.charIdx);
            seg.maxChar = Math.max(seg.maxChar, mapInfo.charIdx);
          }
        }

        const rawRects = [];
        itemSegments.forEach((seg, itemIdx) => {
          const item = items[itemIdx], itemStr = decodedItemStrings[itemIdx] || "";
          if (!item || !item.transform || !itemStr) return;
          const tx = pdfjsLib.Util.transform(cssViewport.transform, item.transform);
          const fontHeight = Math.max(6, Math.hypot(tx[2], tx[3]));
          const fullItemWidth = (item.width ? item.width * renderScaleSnapshot : fontHeight * (itemStr.length * 0.52));
          const st = item.fontName ? textStyles[item.fontName] : null;

          hlMeasureCtx.font = `100px ${(st && st.fontFamily) ? st.fontFamily : 'serif'}`;
          const totalMeasured = hlMeasureCtx.measureText(itemStr).width;
          
          const matchedSubStr = itemStr.slice(seg.minChar, seg.maxChar + 1);
          const subWidthMeasured = hlMeasureCtx.measureText(matchedSubStr).width;
          const startWidthMeasured = hlMeasureCtx.measureText(itemStr.slice(0, seg.minChar)).width;

          let startRatio = totalMeasured > 0 ? (startWidthMeasured / totalMeasured) : (seg.minChar / seg.itemLen);
          let subRatio = totalMeasured > 0 ? (subWidthMeasured / totalMeasured) : ((seg.maxChar - seg.minChar + 1) / seg.itemLen);

          // Khóa trần chiều rộng chống tràn lề
          const charCount = Math.max(1, seg.maxChar - seg.minChar + 1);
          const maxAllowedRatio = (charCount / Math.max(1, seg.itemLen)) * 1.15;
          subRatio = Math.min(subRatio, maxAllowedRatio);

          let subX = tx[4] + fullItemWidth * startRatio;
          let subWidth = Math.max(4, fullItemWidth * subRatio);

          if (totalMeasured > 0 && fontHeight > 0) {
            const realPixelEstimate = (subWidthMeasured / 100) * fontHeight * 1.15;
            if (subWidth > realPixelEstimate * 1.35) {
              subWidth = Math.max(realPixelEstimate, charCount * fontHeight * 0.55);
            }
          }

          rawRects.push({
            left: subX, right: subX + subWidth, top: tx[5] - fontHeight * 0.86, bottom: tx[5] + fontHeight * 0.24,
            baselineY: tx[5], fontH: fontHeight, charStart: startIdx, charEnd: endIdx + 1, boxNum, boxClass
          });
        });

        const mergedWordRects = [];
        for (const r of rawRects) {
          const prev = mergedWordRects[mergedWordRects.length - 1];
          if (prev && Math.abs(prev.baselineY - r.baselineY) <= Math.max(prev.fontH, r.fontH) * 0.45 && (r.left - prev.right) <= Math.max(prev.fontH, r.fontH) * 0.75) {
            prev.left = Math.min(prev.left, r.left);
            prev.right = Math.max(prev.right, r.right);
            prev.top = Math.min(prev.top, r.top);
            prev.bottom = Math.max(prev.bottom, r.bottom);
          } else {
            mergedWordRects.push({ ...r });
          }
        }

        if (mergedWordRects.length > 0) {
          rectsByBox[boxNum].push(...mergedWordRects);
          hitsForTerm.push({ pos: startIdx, end: endIdx + 1, isExact });
        }
        if (rx.lastIndex === match.index) rx.lastIndex++;
      }

      if (hitsForTerm.length > 0) termHitGroupsOnPage.push(hitsForTerm);
    });

    [1, 2].forEach(bNum => {
      const list = rectsByBox[bNum].sort((a, b) => a.charStart - b.charStart || a.left - b.left);
      const mergedBoxRects = [];
      for (const r of list) {
        const prev = mergedBoxRects[mergedBoxRects.length - 1];
        if (prev && Math.abs(prev.baselineY - r.baselineY) <= Math.max(prev.fontH, r.fontH) * 0.45 && (r.charStart - prev.charEnd <= 2) && (r.left - prev.right <= Math.max(prev.fontH, r.fontH) * 0.65)) {
          prev.left = Math.min(prev.left, r.left);
          prev.right = Math.max(prev.right, r.right);
          prev.top = Math.min(prev.top, r.top);
          prev.bottom = Math.max(prev.bottom, r.bottom);
          prev.charEnd = Math.max(prev.charEnd, r.charEnd);
        } else {
          mergedBoxRects.push({ ...r });
        }
      }

      const BORDER_PX = 2;
      mergedBoxRects.forEach(rect => {
        const baseW = Math.max(8, rect.right - rect.left);
        const baseH = Math.max(8, rect.bottom - rect.top);
        const innerW = baseW * 1.05;
        const innerH = baseH * 1.05;
        const cx = (rect.left + rect.right) * 0.5;
        const cy = (rect.top + rect.bottom) * 0.5;

        const boxDiv = document.createElement('div');
        boxDiv.className = rect.boxClass;
        boxDiv.style.left = `${cx - innerW * 0.5 - BORDER_PX}px`;
        boxDiv.style.top = `${cy - innerH * 0.5 - BORDER_PX}px`;
        boxDiv.style.width = `${innerW + BORDER_PX * 2}px`;
        boxDiv.style.height = `${innerH + BORDER_PX * 2}px`;

        overlayDiv.appendChild(boxDiv);
        if (!firstHighlightBoxEl) firstHighlightBoxEl = boxDiv;
        allBoxesInfo.push({ charStart: rect.charStart, charEnd: rect.charEnd, boxDiv });
        totalBoxesDrawn++;
      });
    });

    // 6.2. Vẽ các đoạn Highlight & Note do NGƯỜI ĐỌC TỰ TẠO
    if (pdfState.activeViewerDoc && Array.isArray(pdfState.activeViewerDoc.annotations)) {
      const curFileId = pdfState.activeViewerFileItem?.fileId;
      const userAnnots = pdfState.activeViewerDoc.annotations.filter(a => {
        return (!a.pageNum || a.pageNum === pageNum) && (!a.fileId || !curFileId || a.fileId === curFileId);
      });

      userAnnots.forEach(ann => {
        if (!ann.text) return;
        const annMatcher = buildPhraseMatcher(ann.text);
        if (!annMatcher) return;

        const rxAnn = new RegExp(annMatcher.regex.source, 'giu');
        let aMatch;
        while ((aMatch = rxAnn.exec(targetPageStr)) !== null) {
          const sIdx = aMatch.index, eIdx = aMatch.index + aMatch[0].length - 1;
          const aSegments = new Map();
          for (let pos = sIdx; pos <= eIdx; pos++) {
            const mapInfo = nfcCharToItemMap[pos] || asciiCharToItemMap[pos];
            if (!mapInfo || mapInfo.isVirtualSpace) continue;
            if (!aSegments.has(mapInfo.itemIdx)) {
              aSegments.set(mapInfo.itemIdx, { minChar: mapInfo.charIdx, maxChar: mapInfo.charIdx });
            } else {
              const seg = aSegments.get(mapInfo.itemIdx);
              seg.minChar = Math.min(seg.minChar, mapInfo.charIdx);
              seg.maxChar = Math.max(seg.maxChar, mapInfo.charIdx);
            }
          }

          aSegments.forEach((seg, itemIdx) => {
            const item = items[itemIdx], itemStr = decodedItemStrings[itemIdx] || "";
            if (!item || !item.transform || !itemStr) return;
            const tx = pdfjsLib.Util.transform(cssViewport.transform, item.transform);
            const fontHeight = Math.max(6, Math.hypot(tx[2], tx[3]));
            const fullItemWidth = (item.width ? item.width * renderScaleSnapshot : fontHeight * (itemStr.length * 0.52));
            const subRatio = (seg.maxChar - seg.minChar + 1) / Math.max(1, itemStr.length);
            const startRatio = seg.minChar / Math.max(1, itemStr.length);
            const subX = tx[4] + fullItemWidth * startRatio;
            const subWidth = Math.max(4, fullItemWidth * subRatio);

            const userBox = document.createElement('div');
            const colorClass = ann.color === 'green' ? 'pdf-user-box-green' : (ann.color === 'purple' ? 'pdf-user-box-purple' : 'pdf-user-box-yellow');
            userBox.className = `${colorClass} shadow-sm`;
            userBox.style.left = `${subX - 1}px`;
            userBox.style.top = `${tx[5] - fontHeight * 0.86 - 1}px`;
            userBox.style.width = `${subWidth + 2}px`;
            userBox.style.height = `${fontHeight * 1.1 + 2}px`;
            userBox.title = ann.note ? `📝 Ghi chú: ${ann.note}` : `Đoạn đã highlight`;
            userBox.onclick = (e) => {
              e.stopPropagation();
              if (window.showUserAnnotationDetails) window.showUserAnnotationDetails(ann.id);
            };

            // Nếu có gắn note, hiển thị ghim icon
            if (ann.note) {
              const pin = document.createElement('span');
              pin.className = "note-pin-badge -top-2.5 -right-2 absolute pointer-events-auto";
              pin.textContent = "📝";
              userBox.appendChild(pin);
            }

            overlayDiv.appendChild(userBox);
          });
        }
      });
    }

    let bestClusterBoxEl = firstHighlightBoxEl;
    if (termHitGroupsOnPage.length >= 2) {
      const bestWin = findBestProximityCluster(fullPageNFC, termHitGroupsOnPage);
      if (bestWin) {
        const matchedBox = allBoxesInfo.find(b => b.charStart <= bestWin.endChar && b.charEnd >= bestWin.startChar);
        if (matchedBox && matchedBox.boxDiv) {
          bestClusterBoxEl = matchedBox.boxDiv;
          bestClusterBoxEl.dataset.bestCluster = "1";
        }
      }
    }

    slotEl.dataset.hlCount = String(totalBoxesDrawn);
    if (pageNum === pdfState.activePdfPage) updateActivePageIndicators(pdfState.activePdfPage);

    const shouldScrollHl = autoScrollToBestCluster || slotEl.dataset.pendingScrollHl === "true";
    slotEl.dataset.pendingScrollHl = "false";
    if (shouldScrollHl && bestClusterBoxEl) {
      setTimeout(() => bestClusterBoxEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }), 80);
    }
  } catch (err) {
    slotEl.dataset.rendering = "false";
  }
}

// 7. Cập nhật tỷ lệ hiển thị tức thì cho tất cả trang PDF
export function applyLivePdfSlotsScale(newScale) {
  document.getElementById('pdfZoomLabel').textContent = `${Math.round(newScale * 100)}%`;
  for (let i = 0; i < pdfState.cachedPdfSlotElements.length; i++) {
    const slot = pdfState.cachedPdfSlotElements[i];
    const w = Math.round(parseFloat(slot.dataset.unitW || String(pdfState.pdfUnitWidth)) * newScale);
    const h = Math.round(parseFloat(slot.dataset.unitH || String(pdfState.pdfUnitHeight)) * newScale);
    slot.style.width = `${w}px`;
    slot.style.height = `${h}px`;
    if (slot.dataset.rendered === "true") {
      const canvas = slot.querySelector('.pdf-page-canvas');
      const overlay = slot.querySelector('.pdf-page-overlay');
      if (canvas) { canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; }
      if (overlay) {
        const rs = parseFloat(slot.dataset.renderedScale || String(pdfState.activePdfScale));
        if (rs > 0) {
          overlay.style.transformOrigin = '0 0';
          overlay.style.transform = `scale(${newScale / rs})`;
        }
      }
    }
  }
}

let sharpReRenderTimer = null;
export function scheduleSharpPdfReRenderAtCurrentScale() {
  clearTimeout(sharpReRenderTimer);
  sharpReRenderTimer = setTimeout(() => {
    if (!pdfState.activePdfInstance) return;
    for (let i = 0; i < pdfState.cachedPdfSlotElements.length; i++) {
      if (Math.abs(parseFloat(pdfState.cachedPdfSlotElements[i].dataset.renderedScale || "0") - pdfState.activePdfScale) > 0.03) {
        pdfState.cachedPdfSlotElements[i].dataset.rendered = "false";
      }
    }
    const viewerScrollEl = document.getElementById('viewerScrollContainer');
    const cRect = viewerScrollEl.getBoundingClientRect(), visiblePages = [];
    for (let i = 0; i < pdfState.cachedPdfSlotElements.length; i++) {
      const r = pdfState.cachedPdfSlotElements[i].getBoundingClientRect();
      if (r.bottom >= cRect.top - 250 && r.top <= cRect.bottom + 250) visiblePages.push(i + 1);
    }
    if (visiblePages.length === 0) visiblePages.push(pdfState.activePdfPage);
    visiblePages.forEach(p => {
      if (p >= 1 && p <= pdfState.activePdfInstance.numPages) renderSinglePdfPageSlot(p, false);
    });
  }, 140);
}

// 8. Các hàm xử lý trích xuất tệp & OCR đám mây
export function applyAutomaticOptimalFilterToCanvas(canvas) {
  const w = canvas.width, h = canvas.height;
  if (!w || !h) return;
  const ctx = canvas.getContext('2d'), imgData = ctx.getImageData(0, 0, w, h), data = imgData.data, grayBuf = new Float32Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2], maxC = Math.max(r, g, b), minC = Math.min(r, g, b);
    grayBuf[p] = ((r > 105 && (r - g) > 38 && (r - b) > 38) || ((maxC - minC) > 55 && maxC > 140)) ? 255 : (0.299 * r + 0.587 * g + 0.114 * b);
  }
  const sharpenedBuf = new Float32Array(w * h);
  sharpenedBuf.set(grayBuf);
  for (let y = 1; y < h - 1; y++) {
    const rowOffset = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = rowOffset + x, val = grayBuf[idx] * 3.4 - 0.6 * (grayBuf[idx - w] + grayBuf[idx + w] + grayBuf[idx - 1] + grayBuf[idx + 1]);
      sharpenedBuf[idx] = val < 0 ? 0 : (val > 255 ? 255 : val);
    }
  }
  const contrast = 35, threshold = 190, cf = (259 * (contrast + 255)) / (255 * (259 - contrast));
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const gray = Math.max(0, Math.min(255, cf * (sharpenedBuf[p] - 128) + 128));
    data[i] = data[i + 1] = data[i + 2] = gray >= threshold ? 255 : (gray < threshold - 55 ? Math.max(0, (gray - 25) * 0.65) : ((gray - (threshold - 55)) / 55) * 255);
  }
  ctx.putImageData(imgData, 0, 0);
}

export async function createBestVietnameseOcrWorker(onLogger) {
  let worker;
  try { worker = await Tesseract.createWorker('vie', 1, { langPath: 'https://tessdata.projectnaptha.com/4.0.0_best', logger: onLogger }); }
  catch (err) { worker = await Tesseract.createWorker('vie', 1, { logger: onLogger }); }
  try { await worker.setParameters({ preserve_interword_spaces: '1' }); } catch (e) {}
  return worker;
}

export function reconstructTextFromPdfItems(items) {
  if (!items || items.length === 0) return "";
  let pageStr = "", lastXEnd = null, lastY = null;
  for (const item of items) {
    const str = item.str;
    if (!str) continue;
    const x = item.transform ? item.transform[4] : null;
    const y = item.transform ? item.transform[5] : null;
    const fontH = item.transform ? Math.max(8, Math.hypot(item.transform[2], item.transform[3])) : 10;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > fontH * 0.65) pageStr += "\n";
    else if (lastXEnd !== null && x !== null && (x - lastXEnd) > fontH * 0.22 && !pageStr.endsWith(" ") && !str.startsWith(" ")) pageStr += " ";
    pageStr += str;
    if (x !== null) lastXEnd = x + (item.width || (str.length * fontH * 0.5));
    if (y !== null) lastY = y;
  }
  return cleanAndNormalizeVietnameseText(pageStr);
}

export async function extractPDFBufferWithSmartOCR(arrayBuffer, onProgressMsg, cancelChecker) {
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = "", ocrWorker = null;
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      if (cancelChecker && cancelChecker()) throw new Error('UPLOAD_CANCELED');
      if (onProgressMsg) onProgressMsg(`Trang ${i}/${pdf.numPages}...`);
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const reconstructed = reconstructTextFromPdfItems(content.items || []);
      if (reconstructed.replace(/\s+/g, '').length >= 65) {
        fullText += `[Trang ${i}] ` + reconstructed.trim() + "\n\n";
      } else {
        if (!ocrWorker) {
          if (onProgressMsg) onProgressMsg(`Nạp OCR trang ${i}/${pdf.numPages}...`);
          ocrWorker = await createBestVietnameseOcrWorker(m => {
            if (m.status === 'recognizing text' && onProgressMsg) {
              onProgressMsg(`Quét OCR trang ${i}/${pdf.numPages} (${Math.round(m.progress * 100)}%)...`);
            }
          });
        }
        const viewport = page.getViewport({ scale: 3.0 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        applyAutomaticOptimalFilterToCanvas(canvas);
        const imgDataUrl = canvas.toDataURL('image/png');
        canvas.width = 0; canvas.height = 0;
        const ret = await ocrWorker.recognize(imgDataUrl);
        fullText += `[Trang ${i}] ` + cleanAndNormalizeVietnameseText(ret.data.text || "").trim() + "\n\n";
      }
    }
    return fullText;
  } finally {
    if (ocrWorker) { try { await ocrWorker.terminate(); } catch (e) {} }
    try { await pdf.destroy(); } catch (e) {}
  }
}

export async function extractImageFileWithSuperOCR(fileOrBlob, onProgressMsg, cancelChecker) {
  if (cancelChecker && cancelChecker()) throw new Error('UPLOAD_CANCELED');
  const imgBitmap = await createImageBitmap(fileOrBlob);
  const scale = imgBitmap.width < 1500 ? 3.0 : (imgBitmap.width < 2400 ? 2.0 : 1.35);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(imgBitmap.width * scale);
  canvas.height = Math.round(imgBitmap.height * scale);
  canvas.getContext('2d').drawImage(imgBitmap, 0, 0, canvas.width, canvas.height);
  try { imgBitmap.close(); } catch (e) {}
  applyAutomaticOptimalFilterToCanvas(canvas);
  const dataUrl = canvas.toDataURL('image/png');
  canvas.width = 0; canvas.height = 0;

  if (onProgressMsg) onProgressMsg(`Nạp mô hình OCR ảnh...`);
  let worker = null;
  try {
    worker = await createBestVietnameseOcrWorker(m => {
      if (m.status === 'recognizing text' && onProgressMsg) {
        onProgressMsg(`Quét OCR ảnh: ${Math.round(m.progress * 100)}%...`);
      }
    });
    const ret = await worker.recognize(dataUrl);
    return cleanAndNormalizeVietnameseText(ret.data.text || "");
  } finally {
    if (worker) { try { await worker.terminate(); } catch (e) {} }
  }
}

export function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
