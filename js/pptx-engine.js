// ========================================================
// FILE: js/pptx-engine.js
// BỘ MÁY ĐỌC, HIỂN THỊ & CẮT TRÍCH TÀI LIỆU POWERPOINT (.PPTX) 100% MIỄN PHÍ
// 1. Đọc đúng thứ tự Slide từ presentation.xml (chữ, bảng biểu, ảnh nhúng, ghi chú diễn giả)
// 2. Dựng giao diện từng Slide sắc nét tích hợp sẵn lớp Canvas Khoanh hộp & Ghi chú từng Slide
// 3. Hỗ trợ cắt trích xuất các Slide đã chọn thành 1 tệp .pptx độc lập hoàn chỉnh
// ========================================================

import { cleanAndNormalizeVietnameseText, escapeHtml } from "./firebase-config.js";
import { highlightBothKeywordsInPlainText } from "./search-engine.js";

const IMAGE_MIME_MAP = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml"
};

function getElementsByLocalName(root, localName) {
  if (!root) return [];
  const all = root.getElementsByTagName("*");
  const matched = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) matched.push(all[i]);
  }
  return matched;
}

function getDirectChildrenByLocalName(parent, localName) {
  if (!parent || !parent.childNodes) return [];
  const res = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const ch = parent.childNodes[i];
    if (ch.nodeType === 1 && ch.localName === localName) res.push(ch);
  }
  return res;
}

function extractParagraphText(pNode) {
  const tNodes = getElementsByLocalName(pNode, "t");
  let str = "";
  for (let i = 0; i < tNodes.length; i++) {
    str += tNodes[i].textContent || "";
  }
  return cleanAndNormalizeVietnameseText(str).replace(/\s+/g, " ").trim();
}

function resolveZipRelativePath(baseDir, target) {
  if (!target) return "";
  let clean = target.replace(/^\/+/, "");
  if (clean.startsWith("ppt/")) return clean;
  const parts = (baseDir ? baseDir.split("/") : []).filter(Boolean);
  const segs = clean.split("/");
  for (const s of segs) {
    if (s === "..") parts.pop();
    else if (s && s !== ".") parts.push(s);
  }
  return parts.join("/");
}

// Lấy danh sách đường dẫn slide theo đúng thứ tự trình chiếu
async function getOrderedSlideEntries(zip) {
  const ordered = [];
  try {
    const presFile = zip.file("ppt/presentation.xml");
    const presRelsFile = zip.file("ppt/_rels/presentation.xml.rels");
    if (presFile && presRelsFile) {
      const parser = new DOMParser();
      const presDoc = parser.parseFromString(await presFile.async("string"), "application/xml");
      const relsDoc = parser.parseFromString(await presRelsFile.async("string"), "application/xml");

      const relMap = new Map();
      getElementsByLocalName(relsDoc, "Relationship").forEach(rel => {
        const id = rel.getAttribute("Id");
        const target = rel.getAttribute("Target");
        if (id && target) relMap.set(id, resolveZipRelativePath("ppt", target));
      });

      const sldIds = getElementsByLocalName(presDoc, "sldId");
      sldIds.forEach(sNode => {
        const rId = sNode.getAttribute("r:id") || sNode.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
        const path = rId ? relMap.get(rId) : null;
        if (path && zip.file(path)) {
          ordered.push({ path, rId, sldIdNode: sNode });
        }
      });
    }
  } catch (e) {}

  if (ordered.length > 0) return ordered;

  // Dự phòng: quét trực tiếp thư mục ppt/slides/ theo số thứ tự tăng dần
  const fallbackPaths = Object.keys(zip.files)
    .filter(p => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt((a.match(/slide(\d+)\.xml/i) || [0, 0])[1], 10);
      const nb = parseInt((b.match(/slide(\d+)\.xml/i) || [0, 0])[1], 10);
      return na - nb;
    });

  return fallbackPaths.map(path => ({ path, rId: null }));
}

// 1. Phân tích toàn bộ tệp PowerPoint (.pptx) thành dữ liệu từng Slide + Văn bản tìm kiếm
export async function parsePptxBuffer(bytesOrBuffer, options = { loadImages: true }) {
  if (!window.JSZip) {
    throw new Error("Thiếu thư viện JSZip để đọc PowerPoint (.pptx).");
  }

  const zip = await window.JSZip.loadAsync(bytesOrBuffer);
  const slideEntries = await getOrderedSlideEntries(zip);
  const parser = new DOMParser();

  const slides = [];
  const blobUrls = [];
  const indexedBlocks = [];

  for (let idx = 0; idx < slideEntries.length; idx++) {
    const slideNum = idx + 1;
    const entry = slideEntries[idx];
    const xmlStr = await zip.file(entry.path).async("string");
    const slideDoc = parser.parseFromString(xmlStr, "application/xml");

    // Đọc file quan hệ .rels của Slide để lấy ảnh nhúng và Speaker Notes
    const relsPath = entry.path.replace(/^ppt\/slides\/(.+)$/i, "ppt/slides/_rels/$1.rels");
    const relMap = new Map();
    let notesPath = null;
    if (zip.file(relsPath)) {
      try {
        const relsDoc = parser.parseFromString(await zip.file(relsPath).async("string"), "application/xml");
        getElementsByLocalName(relsDoc, "Relationship").forEach(rel => {
          const id = rel.getAttribute("Id");
          const target = rel.getAttribute("Target");
          const type = (rel.getAttribute("Type") || "").toLowerCase();
          if (id && target) {
            const fullTarget = resolveZipRelativePath("ppt/slides", target);
            relMap.set(id, fullTarget);
            if (type.includes("notesslide")) notesPath = fullTarget;
          }
        });
      } catch (e) {}
    }

    // 1.1. Trích xuất Bảng biểu (<a:tbl>)
    const tables = [];
    const tableNodesSet = new Set();
    const tblNodes = getElementsByLocalName(slideDoc, "tbl");
    tblNodes.forEach(tbl => {
      const rows = [];
      getDirectChildrenByLocalName(tbl, "tr").forEach(tr => {
        const cells = [];
        getDirectChildrenByLocalName(tr, "tc").forEach(tc => {
          const cellParagraphs = getElementsByLocalName(tc, "p");
          cellParagraphs.forEach(p => tableNodesSet.add(p));
          const cellText = cellParagraphs.map(extractParagraphText).filter(Boolean).join("\n");
          cells.push(cellText);
        });
        if (cells.some(c => c.length > 0)) rows.push(cells);
      });
      if (rows.length > 0) tables.push(rows);
    });

    // 1.2. Trích xuất Tiêu đề Slide và các đoạn văn bản (<p:sp>)
    let slideTitle = "";
    const paragraphs = [];
    const seenPara = new Set();

    const spNodes = getElementsByLocalName(slideDoc, "sp");
    spNodes.forEach(sp => {
      const phNodes = getElementsByLocalName(sp, "ph");
      const phType = phNodes.length > 0 ? (phNodes[0].getAttribute("type") || "").toLowerCase() : "";
      const isTitleShape = (phType === "title" || phType === "ctrtitle");
      const isSlideNumShape = (phType === "sldnum" || phType === "ftr" || phType === "dt");

      const pNodes = getElementsByLocalName(sp, "p");
      const shapeLines = [];
      pNodes.forEach(p => {
        if (tableNodesSet.has(p)) return;
        const txt = extractParagraphText(p);
        if (txt) shapeLines.push(txt);
      });

      if (shapeLines.length === 0) return;
      if (isSlideNumShape && shapeLines.every(l => /^\d+$/.test(l))) return;

      if (isTitleShape && !slideTitle) {
        slideTitle = shapeLines.join(" — ");
      } else {
        shapeLines.forEach(line => {
          const key = line.toLowerCase();
          if (!seenPara.has(key)) {
            seenPara.add(key);
            paragraphs.push(line);
          }
        });
      }
    });

    // Bắt thêm text nằm trong Group shapes hoặc SmartArt nếu chưa lấy được
    const allP = getElementsByLocalName(slideDoc, "p");
    allP.forEach(p => {
      if (tableNodesSet.has(p)) return;
      const txt = extractParagraphText(p);
      if (!txt) return;
      const key = txt.toLowerCase();
      if (slideTitle && key === slideTitle.toLowerCase()) return;
      if (!seenPara.has(key)) {
        seenPara.add(key);
        paragraphs.push(txt);
      }
    });

    if (!slideTitle && paragraphs.length > 0) {
      slideTitle = paragraphs.shift();
    }

    // 1.3. Trích xuất Ảnh nhúng trong Slide (khi xem trình đọc)
    const images = [];
    if (options.loadImages) {
      const seenImgPaths = new Set();
      const blipNodes = getElementsByLocalName(slideDoc, "blip");
      for (const blip of blipNodes) {
        const rId = blip.getAttribute("r:embed") || blip.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed");
        const imgPath = rId ? relMap.get(rId) : null;
        if (!imgPath || seenImgPaths.has(imgPath) || !zip.file(imgPath)) continue;
        const ext = (imgPath.split(".").pop() || "").toLowerCase();
        const mime = IMAGE_MIME_MAP[ext];
        if (!mime) continue;
        seenImgPaths.add(imgPath);
        try {
          const imgBytes = await zip.file(imgPath).async("uint8array");
          const url = URL.createObjectURL(new Blob([imgBytes], { type: mime }));
          blobUrls.push(url);
          images.push({ url, name: imgPath.split("/").pop(), mime });
        } catch (e) {}
      }
    }

    // 1.4. Trích xuất Ghi chú diễn giả (Speaker Notes)
    let notesText = "";
    if (notesPath && zip.file(notesPath)) {
      try {
        const notesDoc = parser.parseFromString(await zip.file(notesPath).async("string"), "application/xml");
        const noteLines = getElementsByLocalName(notesDoc, "p")
          .map(extractParagraphText)
          .filter(l => l && !/^\d+$/.test(l));
        notesText = noteLines.join("\n").trim();
      } catch (e) {}
    }

    // Tổng hợp văn bản sạch của Slide cho bộ tìm kiếm
    const plainParts = [];
    if (slideTitle) plainParts.push(slideTitle);
    if (paragraphs.length > 0) plainParts.push(paragraphs.join("\n"));
    tables.forEach(tbl => {
      tbl.forEach(row => {
        const line = row.map(c => c.replace(/\n+/g, " ").trim()).filter(Boolean).join(" | ");
        if (line) plainParts.push(line);
      });
    });
    if (notesText) plainParts.push(`Ghi chú Slide: ${notesText}`);

    const slidePlainText = plainParts.join("\n").trim();
    indexedBlocks.push(`[Trang ${slideNum}]\n${slidePlainText || `(Slide ${slideNum})`}`);

    slides.push({
      slideNum,
      title: slideTitle,
      paragraphs,
      tables,
      images,
      notes: notesText,
      plainText: slidePlainText
    });
  }

  return {
    totalSlides: slides.length,
    slides,
    fullIndexedText: indexedBlocks.join("\n\n").trim(),
    blobUrls
  };
}

// 2. Hàm trích xuất văn bản sạch nhanh dùng khi đăng tải tệp .pptx
export async function extractPptxTextFromArrayBuffer(arrayBuffer) {
  const parsed = await parsePptxBuffer(arrayBuffer, { loadImages: false });
  return parsed.fullIndexedText || "";
}

// 3. Dựng giao diện các Slide PowerPoint sắc nét (có sẵn lớp Canvas Khoanh hộp & ID theo trang)
export function renderPptxSlidesToWrapper(wrapperEl, parsedPptx, kw1 = "", kw2 = "") {
  if (!wrapperEl || !parsedPptx) return [];
  wrapperEl.innerHTML = "";
  const total = parsedPptx.totalSlides || 0;
  const createdSlots = [];

  if (total === 0) {
    wrapperEl.innerHTML = `<div class="bg-white text-slate-600 text-xs sm:text-sm p-8 rounded-xl shadow text-center">Không tìm thấy Slide nào trong tệp PowerPoint này.</div>`;
    return [];
  }

  parsedPptx.slides.forEach(slide => {
    const slot = document.createElement("div");
    slot.id = `pdf-page-slot-${slide.slideNum}`;
    slot.dataset.pageNum = String(slide.slideNum);
    slot.dataset.isSlideSlot = "true";
    slot.className = "pdf-page-slot relative w-full max-w-4xl bg-white text-slate-800 rounded-xl shadow-2xl border border-slate-300 overflow-hidden mx-auto shrink-0 select-text";

    const titleHtml = slide.title
      ? `<h4 class="text-sm sm:text-lg font-extrabold text-slate-900 leading-snug border-b-2 border-[#A51C30]/80 pb-2.5">${highlightBothKeywordsInPlainText(slide.title, kw1, kw2, true)}</h4>`
      : "";

    const bulletsHtml = slide.paragraphs.length > 0
      ? `<ul class="space-y-1.5 text-xs sm:text-sm leading-relaxed text-slate-800 list-disc pl-5">${slide.paragraphs.map(p => `<li class="break-words">${highlightBothKeywordsInPlainText(p, kw1, kw2, true)}</li>`).join("")}</ul>`
      : "";

    const tablesHtml = slide.tables.map(tbl => `
      <div class="overflow-x-auto my-2">
        <table class="w-full border-collapse text-xs sm:text-[13px] border border-slate-300">
          ${tbl.map((row, rIdx) => `
            <tr class="${rIdx === 0 ? 'bg-slate-100 font-bold text-slate-900' : (rIdx % 2 === 0 ? 'bg-slate-50/70' : 'bg-white')}">
              ${row.map(cell => `<td class="border border-slate-300 px-2.5 py-1.5 align-top whitespace-pre-wrap break-words">${highlightBothKeywordsInPlainText(cell, kw1, kw2, true)}</td>`).join("")}
            </tr>
          `).join("")}
        </table>
      </div>
    `).join("");

    const imagesHtml = slide.images.length > 0
      ? `<div class="grid ${slide.images.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'} gap-3 pt-1">
          ${slide.images.map(img => `
            <div class="bg-slate-50 border border-slate-200 rounded-lg p-2 flex items-center justify-center">
              <img src="${img.url}" alt="${escapeHtml(img.name)}" class="max-h-[420px] max-w-full w-auto h-auto object-contain rounded shadow-2xs" />
            </div>
          `).join("")}
        </div>`
      : "";

    const notesHtml = slide.notes
      ? `<div class="mt-3 bg-amber-50/80 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-950 space-y-1">
          <div class="font-bold text-[11px] text-amber-800">📝 Ghi chú diễn giả (Speaker Notes):</div>
          <div class="whitespace-pre-wrap leading-relaxed">${highlightBothKeywordsInPlainText(slide.notes, kw1, kw2, true)}</div>
        </div>`
      : "";

    const emptySlideHint = (!titleHtml && !bulletsHtml && !tablesHtml && !imagesHtml && !notesHtml)
      ? `<div class="text-xs text-slate-400 italic py-12 text-center">Slide ${slide.slideNum} không có nội dung văn bản hoặc hình ảnh hiển thị trực tiếp.</div>`
      : "";

    slot.innerHTML = `
      <div class="relative z-[1] min-h-[260px] sm:min-h-[420px] p-4 sm:p-8 flex flex-col justify-between gap-4">
        <div class="space-y-3.5">
          ${titleHtml}
          ${bulletsHtml}
          ${tablesHtml}
          ${imagesHtml}
          ${emptySlideHint}
          ${notesHtml}
        </div>
        <div class="flex justify-end pt-2 border-t border-slate-100">
          <span class="bg-slate-900/85 text-amber-300 text-[10px] sm:text-[11px] font-bold px-2.5 py-0.5 rounded shadow select-none">Slide ${slide.slideNum} / ${total}</span>
        </div>
      </div>
      <canvas class="pdf-drawing-canvas block absolute inset-0 z-[16]"></canvas>`;

    wrapperEl.appendChild(slot);
    createdSlots.push(slot);
  });

  return createdSlots;
}

// 4. Cắt trích xuất các Slide đã chọn thành 1 tệp .pptx độc lập hoàn chỉnh
export async function buildExtractedPptxBytes(sourceBytes, selectedSlideNums) {
  if (!window.JSZip) {
    throw new Error("Thiếu thư viện JSZip để trích xuất PowerPoint.");
  }
  const keepSet = new Set((selectedSlideNums || []).map(n => parseInt(n, 10)).filter(n => !isNaN(n)));
  if (keepSet.size === 0) return sourceBytes;

  try {
    const zip = await window.JSZip.loadAsync(sourceBytes.slice(0));
    const presFile = zip.file("ppt/presentation.xml");
    const presRelsFile = zip.file("ppt/_rels/presentation.xml.rels");
    if (!presFile || !presRelsFile) return sourceBytes;

    const parser = new DOMParser();
    const serializer = new XMLSerializer();
    const presDoc = parser.parseFromString(await presFile.async("string"), "application/xml");
    const relsDoc = parser.parseFromString(await presRelsFile.async("string"), "application/xml");

    const relNodes = getElementsByLocalName(relsDoc, "Relationship");
    const relMap = new Map();
    relNodes.forEach(rel => {
      const id = rel.getAttribute("Id");
      if (id) relMap.set(id, rel);
    });

    const sldIds = getElementsByLocalName(presDoc, "sldId");
    const removedPartPaths = [];

    sldIds.forEach((sNode, idx) => {
      const slideNum = idx + 1;
      if (!keepSet.has(slideNum)) {
        const rId = sNode.getAttribute("r:id") || sNode.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
        if (sNode.parentNode) sNode.parentNode.removeChild(sNode);
        if (rId && relMap.has(rId)) {
          const relEl = relMap.get(rId);
          const target = relEl.getAttribute("Target") || "";
          const fullPath = resolveZipRelativePath("ppt", target);
          if (fullPath) removedPartPaths.push(fullPath);
          if (relEl.parentNode) relEl.parentNode.removeChild(relEl);
        }
      }
    });

    // Dọn các slide XML không dùng khỏi file .pptx trích xuất để giảm dung lượng
    const ctFile = zip.file("[Content_Types].xml");
    let ctDoc = ctFile ? parser.parseFromString(await ctFile.async("string"), "application/xml") : null;

    removedPartPaths.forEach(slidePath => {
      zip.remove(slidePath);
      const relsPath = slidePath.replace(/^ppt\/slides\/(.+)$/i, "ppt/slides/_rels/$1.rels");
      zip.remove(relsPath);
      if (ctDoc) {
        const overrides = getElementsByLocalName(ctDoc, "Override");
        overrides.forEach(ov => {
          if ((ov.getAttribute("PartName") || "").toLowerCase() === `/${slidePath.toLowerCase()}`) {
            if (ov.parentNode) ov.parentNode.removeChild(ov);
          }
        });
      }
    });

    zip.file("ppt/presentation.xml", serializer.serializeToString(presDoc));
    zip.file("ppt/_rels/presentation.xml.rels", serializer.serializeToString(relsDoc));
    if (ctDoc) {
      zip.file("[Content_Types].xml", serializer.serializeToString(ctDoc));
    }

    return await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  } catch (err) {
    console.warn("Dự phòng giữ nguyên tệp PPTX khi cắt Slide:", err);
    return sourceBytes;
  }
}
