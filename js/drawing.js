// ========================================================
// FILE: js/drawing.js
// NÂNG CẤP ĐA ĐỊNH DẠNG: KHOANH HỘP ĐÁNH DẤU CHUẨN MỰC & TỰ ĐỘNG LƯU ĐÁM MÂY
// 1. Hoạt động mượt mà trên TẤT CẢ định dạng: PDF, PowerPoint (từng Slide), Word, Excel, Ảnh, Text
// 2. Tự động đồng bộ kích thước Canvas theo khung tài liệu đang mở, chống lệch tọa độ
// 3. Hỗ trợ cảm ứng mượt trên điện thoại và phím tắt Ctrl+Z / Ctrl+Y trên PC
// ========================================================

import { db, updateDoc, doc } from "./firebase-config.js";
import { state } from "./state.js";
import { pdfState } from "./pdf-engine.js";

let autoSaveDrawingTimer = null;

// Tìm đúng khung trang/slide đang hiển thị hiện tại (tránh trùng ID giữa PDF và các định dạng khác)
function getActiveVisibleDrawingRoot() {
  const otherW = document.getElementById('otherOriginalWrapper');
  if (otherW && !otherW.classList.contains('hidden')) return otherW;
  const pdfW = document.getElementById('pdfCanvasWrapper');
  if (pdfW && !pdfW.classList.contains('hidden')) return pdfW;
  return document;
}

export function findDrawingSlotByPage(pageNum) {
  const root = getActiveVisibleDrawingRoot();
  const byAttr = root.querySelector(`[data-page-num="${pageNum}"].pdf-page-slot`) || root.querySelector(`#pdf-page-slot-${pageNum}`);
  if (byAttr) return byAttr;
  return document.getElementById(`pdf-page-slot-${pageNum}`);
}

export function syncDrawingCanvasSizeAndRedraw(slotEl, pageNum) {
  if (!slotEl) return;
  const drawCanvas = slotEl.querySelector('.pdf-drawing-canvas');
  if (!drawCanvas) return;
  const w = Math.max(1, Math.round(slotEl.clientWidth || slotEl.offsetWidth || 1));
  const h = Math.max(1, Math.round(slotEl.clientHeight || slotEl.offsetHeight || 1));
  if (drawCanvas.width !== w || drawCanvas.height !== h) {
    drawCanvas.width = w;
    drawCanvas.height = h;
  }
  redrawPageDrawings(pageNum);
}

export function redrawAllVisibleDrawings() {
  const root = getActiveVisibleDrawingRoot();
  const slots = root.querySelectorAll('.pdf-page-slot');
  slots.forEach((slotEl) => {
    const pNum = parseInt(slotEl.dataset.pageNum || "1", 10);
    if (!isNaN(pNum)) {
      syncDrawingCanvasSizeAndRedraw(slotEl, pNum);
    }
  });
}

// Bộ hẹn giờ tự động lưu nét vẽ lên Firebase đám mây (sau 800ms không thao tác)
export function scheduleAutoSaveDrawings() {
  const notice = document.getElementById('drawingAutoSaveNotice');
  if (notice) {
    notice.textContent = "⏳ Đang lưu...";
    notice.className = "text-[10px] text-amber-300 font-bold px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-800 hidden sm:inline";
  }

  clearTimeout(autoSaveDrawingTimer);
  autoSaveDrawingTimer = setTimeout(async () => {
    await window.saveCurrentDrawingsToCloud(true);
    if (notice) {
      notice.textContent = "✓ Đã tự động lưu";
      notice.className = "text-[10px] text-emerald-400 font-bold px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-800 hidden sm:inline";
    }
  }, 800);
}

// 1. Bật / Tắt Chế độ Khoanh hộp đánh dấu trên mọi loại tài liệu
window.toggleDrawingMode = (forceState = null) => {
  pdfState.isDrawingMode = (forceState !== null) ? Boolean(forceState) : !pdfState.isDrawingMode;
  const container = document.getElementById('viewerScrollContainer');
  const toolbar = document.getElementById('drawingToolbar');
  const toggleBtn = document.getElementById('viewerToggleDrawingBtn');

  if (pdfState.isDrawingMode) {
    if (container) container.classList.add('is-drawing-active');
    if (toolbar) toolbar.classList.remove('hidden');
    if (toggleBtn) {
      toggleBtn.className = "h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg bg-emerald-500 text-slate-950 font-extrabold text-[11px] sm:text-xs shadow whitespace-nowrap cursor-pointer";
    }
    window.setDrawTool(pdfState.currentDrawTool === 'eraser' ? 'eraser' : 'box');
    window.setDrawColor(pdfState.currentDrawColor || 'yellow');
    // Đồng bộ lại kích thước Canvas đang hiển thị (đặc biệt cho Word/Excel/Ảnh/PPTX)
    redrawAllVisibleDrawings();
  } else {
    if (container) container.classList.remove('is-drawing-active');
    if (toolbar) toolbar.classList.add('hidden');
    if (toggleBtn) {
      toggleBtn.className = "h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 hover:text-white border border-emerald-500/50 text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer";
    }
  }
};

// 2. Chọn loại công cụ vẽ (Mặc định Khoanh hộp hoặc Tẩy)
window.setDrawTool = (tool = 'box') => {
  pdfState.currentDrawTool = (tool === 'eraser') ? 'eraser' : 'box';
  document.querySelectorAll('.draw-tool-btn').forEach(b => b.classList.remove('active'));
  if (pdfState.currentDrawTool === 'box') document.getElementById('btnDrawBox')?.classList.add('active');
  if (pdfState.currentDrawTool === 'eraser') document.getElementById('btnDrawEraser')?.classList.add('active');
};

// 3. Chọn màu khoanh hộp dạ quang (Vàng, Xanh, Đỏ)
window.setDrawColor = (color = 'yellow') => {
  pdfState.currentDrawColor = color;
  document.querySelectorAll('.draw-color-btn').forEach(b => b.classList.remove('active'));
  if (color === 'yellow') document.getElementById('drawColorYellow')?.classList.add('active');
  if (color === 'green') document.getElementById('drawColorGreen')?.classList.add('active');
  if (color === 'red') document.getElementById('drawColorRed')?.classList.add('active');
};

// 4. Quản lý Lịch sử Hoàn tác (Undo / Redo)
export function recordDrawingHistoryState() {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc) return;
  if (!Array.isArray(pdfState.undoStack)) pdfState.undoStack = [];
  if (!Array.isArray(pdfState.redoStack)) pdfState.redoStack = [];

  const currentDrawings = JSON.parse(JSON.stringify(currentDoc.drawings || []));
  pdfState.undoStack.push(currentDrawings);
  if (pdfState.undoStack.length > 30) pdfState.undoStack.shift();
  pdfState.redoStack = [];
}

window.undoDrawing = () => {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc || !pdfState.undoStack || pdfState.undoStack.length === 0) return;

  const currentDrawings = JSON.parse(JSON.stringify(currentDoc.drawings || []));
  pdfState.redoStack.push(currentDrawings);
  const prevState = pdfState.undoStack.pop();
  currentDoc.drawings = prevState;
  redrawAllVisibleDrawings();
  scheduleAutoSaveDrawings();
};

window.redoDrawing = () => {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc || !pdfState.redoStack || pdfState.redoStack.length === 0) return;

  const currentDrawings = JSON.parse(JSON.stringify(currentDoc.drawings || []));
  pdfState.undoStack.push(currentDrawings);
  const nextState = pdfState.redoStack.pop();
  currentDoc.drawings = nextState;
  redrawAllVisibleDrawings();
  scheduleAutoSaveDrawings();
};

// Gắn phím tắt: Ctrl + Z (Lùi) và Ctrl + Y (Tiến)
window.addEventListener('keydown', (e) => {
  if (!pdfState.isDrawingMode) return;
  const isCtrl = (e.ctrlKey || e.metaKey);
  if (isCtrl && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) window.redoDrawing();
    else window.undoDrawing();
  } else if (isCtrl && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    window.redoDrawing();
  }
});

// 5. Dựng hình hộp khoanh lên Canvas (Nét liền Solid chuẩn mực)
export function redrawPageDrawings(pageNum) {
  const slotEl = findDrawingSlotByPage(pageNum);
  if (!slotEl) return;
  const drawCanvas = slotEl.querySelector('.pdf-drawing-canvas');
  if (!drawCanvas) return;
  const ctx = drawCanvas.getContext('2d');
  const w = drawCanvas.width, h = drawCanvas.height;
  if (!w || !h) return;
  ctx.clearRect(0, 0, w, h);

  const curFileId = state.activeViewerFileItem?.fileId || pdfState.activeViewerFileItem?.fileId;
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  const docDrawings = currentDoc?.drawings || [];
  const pageDrawings = docDrawings.filter(d => (!d.pageNum || d.pageNum === pageNum) && (!d.fileId || !curFileId || d.fileId === curFileId));

  pageDrawings.forEach(item => {
    if (item.type === 'box') {
      ctx.save();
      const bx = item.x * w, by = item.y * h, bw = item.w * w, bh = item.h * h;
      ctx.lineWidth = Math.max(2.5, Math.min(5, w * 0.0035));
      
      ctx.setLineDash([]); 
      ctx.strokeStyle = item.color === 'green' ? '#16a34a' : (item.color === 'red' ? '#dc2626' : '#ca8a04');
      ctx.strokeRect(bx, by, bw, bh);

      ctx.globalAlpha = 0.22;
      ctx.fillStyle = item.color === 'green' ? '#bbf7d0' : (item.color === 'red' ? '#fecaca' : '#fef08a');
      ctx.fillRect(bx, by, bw, bh);
      ctx.restore();
    } else if (item.type === 'freehand' && Array.isArray(item.points) && item.points.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(12, w * 0.022);
      ctx.globalAlpha = 0.42;
      ctx.strokeStyle = item.color === 'green' ? '#22c55e' : (item.color === 'red' ? '#ef4444' : '#facc15');

      ctx.beginPath();
      ctx.moveTo(item.points[0].x * w, item.points[0].y * h);
      for (let i = 1; i < item.points.length; i++) {
        ctx.lineTo(item.points[i].x * w, item.points[i].y * h);
      }
      ctx.stroke();
      ctx.restore();
    }
  });
}

// 6. Xử lý sự kiện Chuột & Cảm ứng vuốt vẽ khoanh hộp trên máy tính & điện thoại
export function setupDrawingInteractionsForSlot(slotEl, pageNum) {
  const drawCanvas = slotEl?.querySelector('.pdf-drawing-canvas');
  if (!drawCanvas || drawCanvas.dataset.bound === 'true') return;
  drawCanvas.dataset.bound = 'true';

  let isDown = false;
  let boxStartX = 0, boxStartY = 0;

  const getCanvasPos = (e) => {
    const rect = drawCanvas.getBoundingClientRect();
    const touchPoint = e.touches ? e.touches[0] : (e.changedTouches ? e.changedTouches[0] : e);
    const clientX = touchPoint ? touchPoint.clientX : 0;
    const clientY = touchPoint ? touchPoint.clientY : 0;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)))
    };
  };

  const startInteraction = (e) => {
    const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
    if (!pdfState.isDrawingMode || !currentDoc) return;
    syncDrawingCanvasSizeAndRedraw(slotEl, pageNum);
    isDown = true;
    pdfState.isUserInteractingDraw = true;
    const pos = getCanvasPos(e);

    if (pdfState.currentDrawTool === 'eraser') {
      recordDrawingHistoryState();
      eraseDrawingAtPos(pageNum, pos);
      return;
    }

    boxStartX = pos.x;
    boxStartY = pos.y;
  };

  const moveInteraction = (e) => {
    const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
    if (!isDown || !pdfState.isDrawingMode || !currentDoc) return;
    if (e.cancelable) e.preventDefault();
    const pos = getCanvasPos(e);
    const ctx = drawCanvas.getContext('2d');
    const w = drawCanvas.width, h = drawCanvas.height;

    if (pdfState.currentDrawTool === 'eraser') {
      eraseDrawingAtPos(pageNum, pos);
      return;
    }

    redrawPageDrawings(pageNum);
    ctx.save();
    const curX = Math.min(boxStartX, pos.x) * w;
    const curY = Math.min(boxStartY, pos.y) * h;
    const curW = Math.abs(pos.x - boxStartX) * w;
    const curH = Math.abs(pos.y - boxStartY) * h;
    ctx.lineWidth = Math.max(2.5, Math.min(5, w * 0.0035));
    ctx.setLineDash([]); 
    ctx.strokeStyle = pdfState.currentDrawColor === 'green' ? '#16a34a' : (pdfState.currentDrawColor === 'red' ? '#dc2626' : '#ca8a04');
    ctx.strokeRect(curX, curY, curW, curH);
    ctx.restore();
  };

  const endInteraction = (e) => {
    if (!isDown) return;
    isDown = false;
    pdfState.isUserInteractingDraw = false;
    const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
    if (!pdfState.isDrawingMode || !currentDoc) return;

    const curFileId = state.activeViewerFileItem?.fileId || pdfState.activeViewerFileItem?.fileId;

    if (pdfState.currentDrawTool === 'box') {
      const pos = getCanvasPos(e);
      const minX = Math.min(boxStartX, pos.x);
      const minY = Math.min(boxStartY, pos.y);
      const bw = Math.abs(pos.x - boxStartX);
      const bh = Math.abs(pos.y - boxStartY);

      if (bw > 0.01 && bh > 0.005) {
        recordDrawingHistoryState();
        if (!Array.isArray(currentDoc.drawings)) currentDoc.drawings = [];
        currentDoc.drawings.push({
          id: "drw_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
          type: 'box',
          color: pdfState.currentDrawColor || 'yellow',
          x: minX, y: minY, w: bw, h: bh,
          pageNum,
          fileId: curFileId || null
        });
        redrawPageDrawings(pageNum);
        scheduleAutoSaveDrawings();
      } else {
        redrawPageDrawings(pageNum);
      }
    }
  };

  drawCanvas.addEventListener('mousedown', startInteraction);
  window.addEventListener('mousemove', moveInteraction);
  window.addEventListener('mouseup', endInteraction);

  drawCanvas.addEventListener('touchstart', startInteraction, { passive: false });
  drawCanvas.addEventListener('touchmove', moveInteraction, { passive: false });
  drawCanvas.addEventListener('touchend', endInteraction);
}

// 7. Tẩy xóa hộp khoanh tại vị trí chạm/bấm
export function eraseDrawingAtPos(pageNum, pos) {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc || !Array.isArray(currentDoc.drawings)) return;
  const curFileId = state.activeViewerFileItem?.fileId || pdfState.activeViewerFileItem?.fileId;
  const drawings = currentDoc.drawings;

  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i];
    if (d.pageNum !== pageNum) continue;
    if (d.fileId && curFileId && d.fileId !== curFileId) continue;

    if (d.type === 'box') {
      if (pos.x >= d.x && pos.x <= (d.x + d.w) && pos.y >= d.y && pos.y <= (d.y + d.h)) {
        drawings.splice(i, 1);
        redrawPageDrawings(pageNum);
        scheduleAutoSaveDrawings();
        break;
      }
    } else if (d.type === 'freehand' && Array.isArray(d.points)) {
      const touched = d.points.some(pt => Math.hypot(pt.x - pos.x, pt.y - pos.y) < 0.035);
      if (touched) {
        drawings.splice(i, 1);
        redrawPageDrawings(pageNum);
        scheduleAutoSaveDrawings();
        break;
      }
    }
  }
}

// 8. Lưu tất cả nét vẽ lên Firestore đám mây (Hỗ trợ chạy ngầm Silent)
window.saveCurrentDrawingsToCloud = async (isSilent = false) => {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc) return;

  try {
    const drawings = currentDoc.drawings || [];
    for (const docId of (currentDoc.allDocIds || [currentDoc.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", docId), { drawings });
    }
  } catch (err) {
    console.error("Lỗi khi lưu nét vẽ đám mây:", err);
    if (!isSilent) {
      alert("Lỗi khi lưu nét vẽ: " + err.message);
    }
  }
};
