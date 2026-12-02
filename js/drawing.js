// ========================================================
// FILE: js/drawing.js
// BƯỚC 7: BỘ CÔNG CỤ BÚT VẼ TỰ DO, KHOANH HỘP & HOÀN TÁC (UNDO/REDO)
// Hỗ trợ cảm ứng mượt mà trên điện thoại và phím tắt Ctrl+Z / Ctrl+Y trên PC
// ========================================================

import { db, updateDoc, doc } from "./firebase-config.js";
import { state } from "./state.js";
import { pdfState } from "./pdf-engine.js";

// 1. Bật / Tắt Chế độ Vẽ & Đánh dấu trên tài liệu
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
    window.setDrawTool(pdfState.currentDrawTool || 'freehand');
    window.setDrawColor(pdfState.currentDrawColor || 'yellow');
  } else {
    if (container) container.classList.remove('is-drawing-active');
    if (toolbar) toolbar.classList.add('hidden');
    if (toggleBtn) {
      toggleBtn.className = "h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 hover:text-white border border-emerald-500/50 text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer";
    }
  }
};

// 2. Chọn loại công cụ vẽ (Bút tự do, Khoanh hộp, Tẩy)
window.setDrawTool = (tool = 'freehand') => {
  pdfState.currentDrawTool = tool;
  document.querySelectorAll('.draw-tool-btn').forEach(b => b.classList.remove('active'));
  if (tool === 'freehand') document.getElementById('btnDrawFreehand')?.classList.add('active');
  if (tool === 'box') document.getElementById('btnDrawBox')?.classList.add('active');
  if (tool === 'eraser') document.getElementById('btnDrawEraser')?.classList.add('active');
};

// 3. Chọn màu vẽ dạ quang (Vàng, Xanh, Đỏ)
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
  pdfState.redoStack = []; // Reset lịch sử làm lại khi có nét vẽ mới
}

window.undoDrawing = () => {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc || !pdfState.undoStack || pdfState.undoStack.length === 0) return;

  const currentDrawings = JSON.parse(JSON.stringify(currentDoc.drawings || []));
  pdfState.redoStack.push(currentDrawings);
  const prevState = pdfState.undoStack.pop();
  currentDoc.drawings = prevState;
  redrawPageDrawings(pdfState.activePdfPage || 1);
};

window.redoDrawing = () => {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc || !pdfState.redoStack || pdfState.redoStack.length === 0) return;

  const currentDrawings = JSON.parse(JSON.stringify(currentDoc.drawings || []));
  pdfState.undoStack.push(currentDrawings);
  const nextState = pdfState.redoStack.pop();
  currentDoc.drawings = nextState;
  redrawPageDrawings(pdfState.activePdfPage || 1);
};

// Gắn phím tắt tiện lợi: Ctrl + Z (Lùi) và Ctrl + Y (Tiến)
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

// 5. Dựng hình nét vẽ và hộp khoanh lên Canvas (Nét liền Solid chuẩn mực)
export function redrawPageDrawings(pageNum) {
  const slotEl = document.getElementById(`pdf-page-slot-${pageNum}`);
  if (!slotEl) return;
  const drawCanvas = slotEl.querySelector('.pdf-drawing-canvas');
  if (!drawCanvas) return;
  const ctx = drawCanvas.getContext('2d');
  const w = drawCanvas.width, h = drawCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const curFileId = state.activeViewerFileItem?.fileId || pdfState.activeViewerFileItem?.fileId;
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  const docDrawings = currentDoc?.drawings || [];
  const pageDrawings = docDrawings.filter(d => (!d.pageNum || d.pageNum === pageNum) && (!d.fileId || !curFileId || d.fileId === curFileId));

  pageDrawings.forEach(item => {
    if (item.type === 'freehand' && Array.isArray(item.points) && item.points.length > 1) {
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
    } else if (item.type === 'box') {
      ctx.save();
      const bx = item.x * w, by = item.y * h, bw = item.w * w, bh = item.h * h;
      ctx.lineWidth = Math.max(2.5, w * 0.0035);
      
      // Nét liền (Solid line) dứt khoát
      ctx.setLineDash([]); 
      ctx.strokeStyle = item.color === 'green' ? '#16a34a' : (item.color === 'red' ? '#dc2626' : '#ca8a04');
      ctx.strokeRect(bx, by, bw, bh);

      ctx.globalAlpha = 0.22;
      ctx.fillStyle = item.color === 'green' ? '#bbf7d0' : (item.color === 'red' ? '#fecaca' : '#fef08a');
      ctx.fillRect(bx, by, bw, bh);
      ctx.restore();
    }
  });
}

// 6. Xử lý sự kiện Chuột & Cảm ứng vuốt vẽ trên thiết bị di động
export function setupDrawingInteractionsForSlot(slotEl, pageNum) {
  const drawCanvas = slotEl.querySelector('.pdf-drawing-canvas');
  if (!drawCanvas || drawCanvas.dataset.bound === 'true') return;
  drawCanvas.dataset.bound = 'true';

  let isDown = false;
  let currentStrokePoints = [];
  let boxStartX = 0, boxStartY = 0;

  const getCanvasPos = (e) => {
    const rect = drawCanvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height))
    };
  };

  const startInteraction = (e) => {
    const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
    if (!pdfState.isDrawingMode || !currentDoc) return;
    isDown = true;
    pdfState.isUserInteractingDraw = true;
    const pos = getCanvasPos(e);

    if (pdfState.currentDrawTool === 'eraser') {
      recordDrawingHistoryState();
      eraseDrawingAtPos(pageNum, pos);
      return;
    }

    if (pdfState.currentDrawTool === 'freehand') {
      currentStrokePoints = [pos];
    } else if (pdfState.currentDrawTool === 'box') {
      boxStartX = pos.x;
      boxStartY = pos.y;
    }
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

    if (pdfState.currentDrawTool === 'freehand') {
      currentStrokePoints.push(pos);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(12, w * 0.022);
      ctx.globalAlpha = 0.42;
      ctx.strokeStyle = pdfState.currentDrawColor === 'green' ? '#22c55e' : (pdfState.currentDrawColor === 'red' ? '#ef4444' : '#facc15');

      const pLen = currentStrokePoints.length;
      if (pLen >= 2) {
        ctx.beginPath();
        ctx.moveTo(currentStrokePoints[pLen - 2].x * w, currentStrokePoints[pLen - 2].y * h);
        ctx.lineTo(currentStrokePoints[pLen - 1].x * w, currentStrokePoints[pLen - 1].y * h);
        ctx.stroke();
      }
      ctx.restore();
    } else if (pdfState.currentDrawTool === 'box') {
      redrawPageDrawings(pageNum);
      ctx.save();
      const curX = Math.min(boxStartX, pos.x) * w;
      const curY = Math.min(boxStartY, pos.y) * h;
      const curW = Math.abs(pos.x - boxStartX) * w;
      const curH = Math.abs(pos.y - boxStartY) * h;
      ctx.lineWidth = Math.max(2.5, w * 0.0035);
      ctx.setLineDash([]); 
      ctx.strokeStyle = pdfState.currentDrawColor === 'green' ? '#16a34a' : (pdfState.currentDrawColor === 'red' ? '#dc2626' : '#ca8a04');
      ctx.strokeRect(curX, curY, curW, curH);
      ctx.restore();
    }
  };

  const endInteraction = (e) => {
    if (!isDown) return;
    isDown = false;
    pdfState.isUserInteractingDraw = false;
    const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
    if (!pdfState.isDrawingMode || !currentDoc) return;

    const curFileId = state.activeViewerFileItem?.fileId || pdfState.activeViewerFileItem?.fileId;

    if (pdfState.currentDrawTool === 'freehand' && currentStrokePoints.length > 1) {
      recordDrawingHistoryState();
      if (!Array.isArray(currentDoc.drawings)) currentDoc.drawings = [];
      currentDoc.drawings.push({
        id: "drw_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
        type: 'freehand',
        color: pdfState.currentDrawColor || 'yellow',
        points: currentStrokePoints,
        pageNum,
        fileId: curFileId || null
      });
      redrawPageDrawings(pageNum);
    } else if (pdfState.currentDrawTool === 'box') {
      const pos = getCanvasPos(e.changedTouches ? e.changedTouches[0] : e);
      const minX = Math.min(boxStartX, pos.x);
      const minY = Math.min(boxStartY, pos.y);
      const bw = Math.abs(pos.x - boxStartX);
      const bh = Math.abs(pos.y - boxStartY);

      if (bw > 0.015 && bh > 0.01) {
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
      }
      redrawPageDrawings(pageNum);
    }
  };

  drawCanvas.addEventListener('mousedown', startInteraction);
  window.addEventListener('mousemove', moveInteraction);
  window.addEventListener('mouseup', endInteraction);

  drawCanvas.addEventListener('touchstart', startInteraction, { passive: false });
  drawCanvas.addEventListener('touchmove', moveInteraction, { passive: false });
  drawCanvas.addEventListener('touchend', endInteraction);
}

// 7. Tẩy xóa nét vẽ hoặc hộp khoanh tại vị trí chạm/bấm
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
        break;
      }
    } else if (d.type === 'freehand' && Array.isArray(d.points)) {
      const touched = d.points.some(pt => Math.hypot(pt.x - pos.x, pt.y - pos.y) < 0.035);
      if (touched) {
        drawings.splice(i, 1);
        redrawPageDrawings(pageNum);
        break;
      }
    }
  }
}

// 8. Đồng bộ lưu tất cả nét vẽ lên Firestore đám mây
window.saveCurrentDrawingsToCloud = async () => {
  const currentDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  if (!currentDoc) return;
  const btn = document.getElementById('btnSaveDrawingsCloud');
  const origText = btn ? btn.innerHTML : "";
  if (btn) { btn.innerHTML = "⏳ Đang lưu..."; btn.disabled = true; }

  try {
    const drawings = currentDoc.drawings || [];
    for (const docId of (currentDoc.allDocIds || [currentDoc.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", docId), { drawings });
    }
    if (btn) btn.innerHTML = "✅ Đã lưu!";
    setTimeout(() => { if (btn) { btn.innerHTML = origText; btn.disabled = false; } }, 1400);
  } catch (err) {
    alert("Lỗi khi lưu nét vẽ: " + err.message);
    if (btn) { btn.innerHTML = origText; btn.disabled = false; }
  }
};
