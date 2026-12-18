// ========================================================
// FILE: js/pptx-engine.js
// BỘ MÁY DỰNG ĐỒ HỌA POWERPOINT (.PPTX) CHUẨN TỌA ĐỘ GIỐNG BẢN GỐC (100% MIỄN PHÍ)
// 1. Kế thừa đầy đủ: Theme Color + clrMap/clrMapOvr + Slide Master + Slide Layout
// 2. Dựng chính xác: Nền (màu/gradient/ảnh), Logo, Tọa độ X/Y, Cỡ chữ, Màu chữ, Nhóm hình (grpSp)
// 3. Dựng Bảng biểu (độ rộng cột, gộp ô, màu tiêu đề) + Vẽ Biểu đồ SVG (cột/đường/tròn) + SmartArt
// 4. Đảm bảo 100% không mất dữ liệu tìm kiếm & tương thích Khoanh hộp, Ghi chú, Highlight, Trích Slide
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

const DEFAULT_THEME_COLORS = {
  dk1: "000000", lt1: "FFFFFF",
  dk2: "1F497D", lt2: "EEECE1",
  accent1: "4F81BD", accent2: "C0504D", accent3: "9BBB59",
  accent4: "8064A2", accent5: "4BACC6", accent6: "F79646",
  hlink: "0000FF", folHlink: "800080"
};

const DEFAULT_CLR_MAP = {
  bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2",
  accent1: "accent1", accent2: "accent2", accent3: "accent3",
  accent4: "accent4", accent5: "accent5", accent6: "accent6",
  hlink: "hlink", folHlink: "folHlink"
};

// --- TIỆN ÍCH XML AN TOÀN TRÊN MỌI TRÌNH DUYỆT ---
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

function getFirstDirectChild(parent, localName) {
  if (!parent || !parent.childNodes) return null;
  for (let i = 0; i < parent.childNodes.length; i++) {
    const ch = parent.childNodes[i];
    if (ch.nodeType === 1 && ch.localName === localName) return ch;
  }
  return null;
}

function getAttr(el, name) {
  if (!el) return null;
  const direct = el.getAttribute(name);
  if (direct !== null) return direct;
  if (name.includes(":")) {
    const local = name.split(":")[1];
    for (let i = 0; i < (el.attributes?.length || 0); i++) {
      const a = el.attributes[i];
      if (a.localName === local) return a.value;
    }
  }
  return null;
}

function resolveZipRelativePath(baseFileOrDir, target) {
  if (!target) return "";
  let clean = target.replace(/^\/+/, "");
  if (clean.startsWith("ppt/")) return clean;
  const dir = baseFileOrDir.includes(".") ? baseFileOrDir.replace(/\/[^/]+$/, "") : baseFileOrDir;
  const parts = dir.split("/").filter(Boolean);
  for (const s of clean.split("/")) {
    if (s === "..") parts.pop();
    else if (s && s !== ".") parts.push(s);
  }
  return parts.join("/");
}

function getRelsPathForPart(partPath) {
  const idx = partPath.lastIndexOf("/");
  if (idx === -1) return `_rels/${partPath}.rels`;
  return `${partPath.slice(0, idx)}/_rels/${partPath.slice(idx + 1)}.rels`;
}

// --- TIỆN ÍCH MÀU SẮC THEME + BIẾN ĐỔI LUMMOD/TINT/SHADE ---
function hexToRgb(hex) {
  const c = (hex || "000000").replace("#", "");
  const full = c.length === 3 ? c.split("").map(x => x + x).join("") : c.padEnd(6, "0").slice(0, 6);
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex(r, g, b) {
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${cl(r)}${cl(g)}${cl(b)}`;
}

function isColorDark(cssColor) {
  if (!cssColor || cssColor === "transparent") return false;
  const hexMatch = cssColor.match(/#([0-9a-f]{6})/i);
  if (!hexMatch) return false;
  const { r, g, b } = hexToRgb(hexMatch[1]);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.48;
}

function applyColorModifiers(baseHex, colorNode) {
  let { r, g, b } = hexToRgb(baseHex);
  let alpha = 1.0;

  const mods = colorNode?.childNodes || [];
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    if (m.nodeType !== 1) continue;
    const val = parseInt(getAttr(m, "val") || "0", 10) / 100000;
    if (m.localName === "tint") {
      r = r * val + 255 * (1 - val);
      g = g * val + 255 * (1 - val);
      b = b * val + 255 * (1 - val);
    } else if (m.localName === "shade") {
      r = r * val;
      g = g * val;
      b = b * val;
    } else if (m.localName === "lumMod") {
      r = r * val;
      g = g * val;
      b = b * val;
    } else if (m.localName === "lumOff") {
      r = r + 255 * val;
      g = g + 255 * val;
      b = b + 255 * val;
    } else if (m.localName === "alpha") {
      alpha = Math.max(0, Math.min(1, val));
    }
  }

  if (alpha < 0.99) {
    return `rgba(${Math.round(Math.max(0, Math.min(255, r)))}, ${Math.round(Math.max(0, Math.min(255, g)))}, ${Math.round(Math.max(0, Math.min(255, b)))}, ${alpha.toFixed(2)})`;
  }
  return rgbToHex(r, g, b);
}

function resolveColorNode(parentNode, themeColors, clrMap) {
  if (!parentNode) return null;
  const srgb = getFirstDirectChild(parentNode, "srgbClr");
  if (srgb) {
    const v = getAttr(srgb, "val");
    return v ? applyColorModifiers(v, srgb) : null;
  }
  const scheme = getFirstDirectChild(parentNode, "schemeClr");
  if (scheme) {
    const key = getAttr(scheme, "val");
    if (!key) return null;
    const mapped = (clrMap && clrMap[key]) ? clrMap[key] : key;
    const hex = (themeColors && themeColors[mapped]) || (themeColors && themeColors[key]) || DEFAULT_THEME_COLORS[mapped] || DEFAULT_THEME_COLORS[key] || "000000";
    return applyColorModifiers(hex, scheme);
  }
  const sys = getFirstDirectChild(parentNode, "sysClr");
  if (sys) {
    const v = getAttr(sys, "lastClr") || getAttr(sys, "val");
    if (v && /^[0-9a-f]{6}$/i.test(v)) return applyColorModifiers(v, sys);
    return v === "window" ? "#FFFFFF" : "#000000";
  }
  const prst = getFirstDirectChild(parentNode, "prstClr");
  if (prst) {
    const v = getAttr(prst, "val");
    return v || null;
  }
  return null;
}

function parseClrMapAttributes(node, fallbackMap) {
  const out = { ...(fallbackMap || DEFAULT_CLR_MAP) };
  if (!node || !node.attributes) return out;
  for (let i = 0; i < node.attributes.length; i++) {
    const a = node.attributes[i];
    if (Object.prototype.hasOwnProperty.call(DEFAULT_CLR_MAP, a.localName)) {
      out[a.localName] = a.value;
    }
  }
  return out;
}

function parseColorMapOverride(docXml, baseClrMap) {
  const ovr = getElementsByLocalName(docXml, "clrMapOvr")[0];
  if (!ovr) return baseClrMap;
  const overrideMapping = getFirstDirectChild(ovr, "overrideClrMapping");
  if (overrideMapping) {
    return parseClrMapAttributes(overrideMapping, baseClrMap);
  }
  return baseClrMap;
}

async function parseRelsFile(zip, partPath, parser) {
  const map = new Map();
  const relsPath = getRelsPathForPart(partPath);
  if (!zip.file(relsPath)) return map;
  try {
    const doc = parser.parseFromString(await zip.file(relsPath).async("string"), "application/xml");
    getElementsByLocalName(doc, "Relationship").forEach(rel => {
      const id = getAttr(rel, "Id");
      const target = getAttr(rel, "Target");
      const type = (getAttr(rel, "Type") || "").toLowerCase();
      if (id && target) {
        map.set(id, { target: resolveZipRelativePath(partPath, target), type });
      }
    });
  } catch (e) {}
  return map;
}

async function parseThemeColors(zip, themePath, parser) {
  const colors = { ...DEFAULT_THEME_COLORS };
  const bgFillStyles = [];
  if (!themePath || !zip.file(themePath)) return { colors, bgFillStyles };
  try {
    const doc = parser.parseFromString(await zip.file(themePath).async("string"), "application/xml");
    const scheme = getElementsByLocalName(doc, "clrScheme")[0];
    if (scheme) {
      for (let i = 0; i < scheme.childNodes.length; i++) {
        const ch = scheme.childNodes[i];
        if (ch.nodeType !== 1) continue;
        const srgb = getFirstDirectChild(ch, "srgbClr");
        const sys = getFirstDirectChild(ch, "sysClr");
        const hex = (srgb && getAttr(srgb, "val")) || (sys && getAttr(sys, "lastClr"));
        if (hex && /^[0-9a-f]{6}$/i.test(hex)) {
          colors[ch.localName] = hex;
        }
      }
    }
    const bgLst = getElementsByLocalName(doc, "bgFillStyleLst")[0];
    if (bgLst) {
      for (let i = 0; i < bgLst.childNodes.length; i++) {
        if (bgLst.childNodes[i].nodeType === 1) bgFillStyles.push(bgLst.childNodes[i]);
      }
    }
  } catch (e) {}
  return { colors, bgFillStyles };
}

// --- TRÍCH XUẤT FILL (MÀU ĐƠN, GRADIENT, ẢNH NỀN) ---
async function resolveFillCss(containerNode, ctx) {
  if (!containerNode) return null;
  if (getFirstDirectChild(containerNode, "noFill")) return { type: "none", css: "transparent" };

  const solid = getFirstDirectChild(containerNode, "solidFill");
  if (solid) {
    const col = resolveColorNode(solid, ctx.themeColors, ctx.clrMap);
    if (col) return { type: "solid", css: col, baseColor: col };
  }

  const grad = getFirstDirectChild(containerNode, "gradFill");
  if (grad) {
    const gsLst = getFirstDirectChild(grad, "gsLst");
    const stops = [];
    if (gsLst) {
      getDirectChildrenByLocalName(gsLst, "gs").forEach(gs => {
        const pos = Math.round((parseInt(getAttr(gs, "pos") || "0", 10) / 100000) * 100);
        const col = resolveColorNode(gs, ctx.themeColors, ctx.clrMap);
        if (col) stops.push({ pos, col });
      });
    }
    if (stops.length >= 2) {
      stops.sort((a, b) => a.pos - b.pos);
      const lin = getFirstDirectChild(grad, "lin");
      const ang = lin ? Math.round(parseInt(getAttr(lin, "ang") || "5400000", 10) / 60000) : 90;
      const cssAngle = (ang + 90) % 360;
      const css = `linear-gradient(${cssAngle}deg, ${stops.map(s => `${s.col} ${s.pos}%`).join(", ")})`;
      return { type: "gradient", css, baseColor: stops[0].col };
    } else if (stops.length === 1) {
      return { type: "solid", css: stops[0].col, baseColor: stops[0].col };
    }
  }

  const blipFill = getFirstDirectChild(containerNode, "blipFill");
  if (blipFill && ctx.loadImages) {
    const blip = getFirstDirectChild(blipFill, "blip");
    const rId = blip ? getAttr(blip, "r:embed") : null;
    const url = rId ? await ctx.loadImageByRelId(rId, ctx.rels) : null;
    if (url) {
      return { type: "image", css: `url('${url}') center / cover no-repeat`, baseColor: "#FFFFFF" };
    }
  }
  return null;
}

async function resolveBackgroundCss(xmlDoc, rels, ctx) {
  const cSld = getElementsByLocalName(xmlDoc, "cSld")[0];
  const bg = cSld ? getFirstDirectChild(cSld, "bg") : null;
  if (!bg) return null;

  const bgPr = getFirstDirectChild(bg, "bgPr");
  if (bgPr) {
    return await resolveFillCss(bgPr, { ...ctx, rels });
  }

  const bgRef = getFirstDirectChild(bg, "bgRef");
  if (bgRef) {
    const col = resolveColorNode(bgRef, ctx.themeColors, ctx.clrMap);
    if (col) return { type: "solid", css: col, baseColor: col };
  }
  return null;
}

// --- TRÍCH XUẤT TỌA ĐỘ XFRM ---
function readXfrm(node) {
  if (!node) return null;
  const xfrm = getFirstDirectChild(node, "xfrm");
  if (!xfrm) return null;
  const off = getFirstDirectChild(xfrm, "off");
  const ext = getFirstDirectChild(xfrm, "ext");
  if (!off || !ext) return null;
  const x = parseInt(getAttr(off, "x") || "0", 10);
  const y = parseInt(getAttr(off, "y") || "0", 10);
  const cx = parseInt(getAttr(ext, "cx") || "0", 10);
  const cy = parseInt(getAttr(ext, "cy") || "0", 10);
  const rot = parseInt(getAttr(xfrm, "rot") || "0", 10) / 60000;
  const chOff = getFirstDirectChild(xfrm, "chOff");
  const chExt = getFirstDirectChild(xfrm, "chExt");
  return {
    x, y, cx, cy, rot,
    chX: chOff ? parseInt(getAttr(chOff, "x") || "0", 10) : x,
    chY: chOff ? parseInt(getAttr(chOff, "y") || "0", 10) : y,
    chCx: chExt ? parseInt(getAttr(chExt, "cx") || "0", 10) : cx,
    chCy: chExt ? parseInt(getAttr(chExt, "cy") || "0", 10) : cy
  };
}

function getPlaceholderInfo(spNode) {
  const nvSpPr = getFirstDirectChild(spNode, "nvSpPr");
  const nvPr = nvSpPr ? getFirstDirectChild(nvSpPr, "nvPr") : null;
  const ph = nvPr ? getFirstDirectChild(nvPr, "ph") : null;
  if (!ph) return null;
  return {
    type: (getAttr(ph, "type") || "body").toLowerCase(),
    idx: getAttr(ph, "idx") || ""
  };
}

function extractPlaceholdersMap(xmlDoc) {
  const byIdx = new Map();
  const byType = new Map();
  if (!xmlDoc) return { byIdx, byType };
  const spTree = getElementsByLocalName(xmlDoc, "spTree")[0];
  if (!spTree) return { byIdx, byType };

  getDirectChildrenByLocalName(spTree, "sp").forEach(sp => {
    const ph = getPlaceholderInfo(sp);
    if (!ph) return;
    const spPr = getFirstDirectChild(sp, "spPr");
    const xfrm = readXfrm(spPr);
    const txBody = getFirstDirectChild(sp, "txBody");
    const lstStyle = txBody ? getFirstDirectChild(txBody, "lstStyle") : null;
    const bodyPr = txBody ? getFirstDirectChild(txBody, "bodyPr") : null;
    const info = { sp, ph, xfrm, lstStyle, bodyPr, spPr };
    if (ph.idx) byIdx.set(ph.idx, info);
    if (ph.type && !byType.has(ph.type)) byType.set(ph.type, info);
  });
  return { byIdx, byType };
}

function lookupPlaceholderInherited(ph, layoutPhMap, masterPhMap) {
  if (!ph) return { layoutInfo: null, masterInfo: null };
  const findIn = (map) => {
    if (!map) return null;
    if (ph.idx && map.byIdx.has(ph.idx)) return map.byIdx.get(ph.idx);
    if (ph.type && map.byType.has(ph.type)) return map.byType.get(ph.type);
    if (ph.type === "ctrtitle" && map.byType.has("title")) return map.byType.get("title");
    if (ph.type === "subtitle" && map.byType.has("body")) return map.byType.get("body");
    return null;
  };
  return {
    layoutInfo: findIn(layoutPhMap),
    masterInfo: findIn(masterPhMap)
  };
}

function readLevelStyle(lstStyleNode, lvl, themeColors, clrMap) {
  if (!lstStyleNode) return {};
  const tagName = `lvl${Math.max(1, Math.min(9, (lvl || 0) + 1))}pPr`;
  const lvlNode = getFirstDirectChild(lstStyleNode, tagName) || getFirstDirectChild(lstStyleNode, "defPPr");
  if (!lvlNode) return {};
  const defRPr = getFirstDirectChild(lvlNode, "defRPr");
  const szRaw = defRPr ? getAttr(defRPr, "sz") : null;
  const bRaw = defRPr ? getAttr(defRPr, "b") : null;
  const iRaw = defRPr ? getAttr(defRPr, "i") : null;
  const solid = defRPr ? getFirstDirectChild(defRPr, "solidFill") : null;
  const color = solid ? resolveColorNode(solid, themeColors, clrMap) : null;
  const algn = getAttr(lvlNode, "algn");
  const buNone = Boolean(getFirstDirectChild(lvlNode, "buNone"));
  const buChar = getFirstDirectChild(lvlNode, "buChar");
  const buAuto = getFirstDirectChild(lvlNode, "buAutoNum");
  return {
    fontSizePt: szRaw ? parseInt(szRaw, 10) / 100 : null,
    bold: bRaw !== null ? (bRaw === "1" || bRaw === "true") : null,
    italic: iRaw !== null ? (iRaw === "1" || iRaw === "true") : null,
    color,
    align: algn || null,
    hasBullet: buNone ? false : (buChar || buAuto ? true : null),
    bulletChar: buChar ? (getAttr(buChar, "char") || "•") : null
  };
}

// --- VẼ BIỂU ĐỒ SVG (CỘT / THANH / ĐƯỜNG / TRÒN) TỪ PPT/CHARTS/CHART*.XML ---
function parseAndRenderChartSvg(chartXmlDoc, themeColors, clrMap) {
  const extractedTexts = [];
  if (!chartXmlDoc) return { html: "", plainText: "" };

  const titleNode = getElementsByLocalName(chartXmlDoc, "title")[0];
  const chartTitle = titleNode
    ? getElementsByLocalName(titleNode, "t").map(n => n.textContent || "").join("").trim()
    : "";
  if (chartTitle) extractedTexts.push(chartTitle);

  const barChart = getElementsByLocalName(chartXmlDoc, "barChart")[0];
  const lineChart = getElementsByLocalName(chartXmlDoc, "lineChart")[0];
  const pieChart = getElementsByLocalName(chartXmlDoc, "pieChart")[0] || getElementsByLocalName(chartXmlDoc, "doughnutChart")[0];
  const areaChart = getElementsByLocalName(chartXmlDoc, "areaChart")[0];

  const chartNode = barChart || lineChart || pieChart || areaChart;
  if (!chartNode) {
    const allT = getElementsByLocalName(chartXmlDoc, "t").map(n => n.textContent || "").filter(Boolean);
    return { html: "", plainText: allT.join(" ") };
  }

  const paletteKeys = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];
  const palette = paletteKeys.map(k => `#${themeColors[k] || DEFAULT_THEME_COLORS[k]}`);

  const seriesList = [];
  let categories = [];

  getDirectChildrenByLocalName(chartNode, "ser").forEach((ser, sIdx) => {
    const txNode = getFirstDirectChild(ser, "tx");
    let serName = "";
    if (txNode) {
      const vNodes = getElementsByLocalName(txNode, "v");
      serName = vNodes.map(v => v.textContent || "").join(" ").trim();
    }
    if (serName) extractedTexts.push(serName);

    const spPr = getFirstDirectChild(ser, "spPr");
    const solid = spPr ? getFirstDirectChild(spPr, "solidFill") : null;
    const serColor = (solid ? resolveColorNode(solid, themeColors, clrMap) : null) || palette[sIdx % palette.length];

    const catNode = getFirstDirectChild(ser, "cat");
    if (catNode && categories.length === 0) {
      const pts = getElementsByLocalName(catNode, "pt");
      const tmpCats = [];
      pts.forEach(pt => {
        const idx = parseInt(getAttr(pt, "idx") || String(tmpCats.length), 10);
        const v = getFirstDirectChild(pt, "v")?.textContent?.trim() || "";
        tmpCats[idx] = v;
      });
      categories = tmpCats.filter(x => x !== undefined);
      if (categories.length > 0) extractedTexts.push(categories.join(" | "));
    }

    const valNode = getFirstDirectChild(ser, "val");
    const vals = [];
    if (valNode) {
      getElementsByLocalName(valNode, "pt").forEach(pt => {
        const idx = parseInt(getAttr(pt, "idx") || String(vals.length), 10);
        const v = parseFloat(getFirstDirectChild(pt, "v")?.textContent || "0");
        vals[idx] = isNaN(v) ? 0 : v;
      });
    }
    seriesList.push({ name: serName, color: serColor, values: vals });
  });

  if (seriesList.length === 0) {
    return { html: "", plainText: extractedTexts.join("\n") };
  }

  const maxPoints = Math.max(categories.length, ...seriesList.map(s => s.values.length), 1);
  let maxVal = 0;
  seriesList.forEach(s => s.values.forEach(v => { if (v > maxVal) maxVal = v; }));
  if (maxVal <= 0) maxVal = 10;

  const svgW = 520, svgH = 260;
  const padL = 42, padR = 16, padT = chartTitle ? 30 : 14, padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  let svgBody = "";
  if (chartTitle) {
    svgBody += `<text x="${svgW / 2}" y="19" text-anchor="middle" font-size="13" font-weight="700" fill="#1E293B">${escapeHtml(chartTitle)}</text>`;
  }

  if (pieChart) {
    const vals = seriesList[0].values || [];
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = svgW * 0.4, cy = padT + plotH / 2, r = Math.min(plotW * 0.35, plotH * 0.45);
    let startAngle = -Math.PI / 2;
    vals.forEach((v, i) => {
      const slice = (Math.max(0, v) / total) * Math.PI * 2;
      const endAngle = startAngle + slice;
      const x1 = cx + r * Math.cos(startAngle), y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle), y2 = cy + r * Math.sin(endAngle);
      const largeArc = slice > Math.PI ? 1 : 0;
      const col = palette[i % palette.length];
      svgBody += `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z" fill="${col}" stroke="#FFFFFF" stroke-width="1.5"/>`;
      startAngle = endAngle;
    });
    // Legend
    categories.slice(0, 7).forEach((cat, i) => {
      const ly = padT + 14 + i * 20;
      svgBody += `<rect x="${svgW * 0.68}" y="${ly - 9}" width="10" height="10" rx="2" fill="${palette[i % palette.length]}"/>`;
      svgBody += `<text x="${svgW * 0.68 + 15}" y="${ly}" font-size="10" fill="#334155">${escapeHtml(String(cat).slice(0, 22))}</text>`;
    });
  } else {
    // Grid lines
    for (let g = 0; g <= 4; g++) {
      const gy = padT + plotH - (g / 4) * plotH;
      const gVal = Math.round((maxVal * g) / 4);
      svgBody += `<line x1="${padL}" y1="${gy}" x2="${svgW - padR}" y2="${gy}" stroke="#CBD5E1" stroke-width="0.8"/>`;
      svgBody += `<text x="${padL - 6}" y="${gy + 3}" text-anchor="end" font-size="9" fill="#64748B">${gVal}</text>`;
    }

    if (lineChart) {
      const stepX = maxPoints > 1 ? (plotW / (maxPoints - 1)) : plotW / 2;
      seriesList.forEach(s => {
        const pts = [];
        for (let i = 0; i < maxPoints; i++) {
          const px = padL + i * stepX;
          const py = padT + plotH - ((s.values[i] || 0) / maxVal) * plotH;
          pts.push(`${px},${py}`);
          svgBody += `<circle cx="${px}" cy="${py}" r="3.5" fill="${s.color}" stroke="#FFFFFF" stroke-width="1"/>`;
        }
        svgBody += `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" points="${pts.join(" ")}"/>`;
      });
    } else {
      // Bar / Column chart
      const groupW = plotW / maxPoints;
      const barPad = Math.max(3, groupW * 0.16);
      const innerW = Math.max(4, groupW - barPad * 2);
      const barW = Math.max(3, innerW / seriesList.length);

      seriesList.forEach((s, sIdx) => {
        for (let i = 0; i < maxPoints; i++) {
          const v = Math.max(0, s.values[i] || 0);
          const bh = (v / maxVal) * plotH;
          const bx = padL + i * groupW + barPad + sIdx * barW;
          const by = padT + plotH - bh;
          svgBody += `<rect x="${bx}" y="${by}" width="${Math.max(2, barW - 1)}" height="${bh}" fill="${s.color}" rx="1"/>`;
        }
      });
    }

    // Category labels
    const groupW = plotW / maxPoints;
    const labelStep = maxPoints > 10 ? Math.ceil(maxPoints / 8) : 1;
    for (let i = 0; i < maxPoints; i += labelStep) {
      const lx = lineChart && maxPoints > 1 ? (padL + i * (plotW / (maxPoints - 1))) : (padL + i * groupW + groupW / 2);
      const label = String(categories[i] || (i + 1)).slice(0, 12);
      svgBody += `<text x="${lx}" y="${svgH - 12}" text-anchor="middle" font-size="9" fill="#475569">${escapeHtml(label)}</text>`;
    }
  }

  const html = `<svg viewBox="0 0 ${svgW} ${svgH}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" style="display:block;">${svgBody}</svg>`;
  return { html, plainText: extractedTexts.join("\n") };
}

// --- TRÍCH XUẤT DANH SÁCH SLIDE THEO ĐÚNG THỨ TỰ TRÌNH CHIẾU ---
async function getOrderedSlideEntries(zip, parser) {
  const ordered = [];
  let slideCx = 12192000; // 16:9 chuẩn (13.333 in)
  let slideCy = 6858000;  // 7.5 in
  try {
    const presFile = zip.file("ppt/presentation.xml");
    const presRelsFile = zip.file("ppt/_rels/presentation.xml.rels");
    if (presFile) {
      const presDoc = parser.parseFromString(await presFile.async("string"), "application/xml");
      const sldSz = getElementsByLocalName(presDoc, "sldSz")[0];
      if (sldSz) {
        const cx = parseInt(getAttr(sldSz, "cx") || "0", 10);
        const cy = parseInt(getAttr(sldSz, "cy") || "0", 10);
        if (cx > 0 && cy > 0) { slideCx = cx; slideCy = cy; }
      }
      if (presRelsFile) {
        const relsDoc = parser.parseFromString(await presRelsFile.async("string"), "application/xml");
        const relMap = new Map();
        getElementsByLocalName(relsDoc, "Relationship").forEach(rel => {
          const id = getAttr(rel, "Id");
          const target = getAttr(rel, "Target");
          if (id && target) relMap.set(id, resolveZipRelativePath("ppt/presentation.xml", target));
        });
        getElementsByLocalName(presDoc, "sldId").forEach(sNode => {
          const rId = getAttr(sNode, "r:id");
          const path = rId ? relMap.get(rId) : null;
          if (path && zip.file(path)) ordered.push({ path, rId });
        });
      }
    }
  } catch (e) {}

  if (ordered.length > 0) return { entries: ordered, slideCx, slideCy };

  const fallbackPaths = Object.keys(zip.files)
    .filter(p => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt((a.match(/slide(\d+)\.xml/i) || [0, 0])[1], 10);
      const nb = parseInt((b.match(/slide(\d+)\.xml/i) || [0, 0])[1], 10);
      return na - nb;
    });
  return { entries: fallbackPaths.map(path => ({ path, rId: null })), slideCx, slideCy };
}

// ============================================================================
// 1. PHÂN TÍCH ĐẦY ĐỦ TỆP POWERPOINT (.PPTX) THÀNH CÂY ĐỒ HỌA + VĂN BẢN TÌM KIẾM
// ============================================================================
export async function parsePptxBuffer(bytesOrBuffer, options = { loadImages: true }) {
  if (!window.JSZip) {
    throw new Error("Thiếu thư viện JSZip để đọc PowerPoint (.pptx).");
  }

  const zip = await window.JSZip.loadAsync(bytesOrBuffer);
  const parser = new DOMParser();
  const { entries: slideEntries, slideCx, slideCy } = await getOrderedSlideEntries(zip, parser);

  const logicalW = 960;
  const logicalH = Math.max(420, Math.round(logicalW * (slideCy / slideCx)));
  const ptToPx = (pt) => Number(((pt * 12700 / slideCx) * logicalW).toFixed(1));

  // Cache hình ảnh & XML đã nạp để mở siêu nhanh
  const imageUrlCache = new Map();
  const blobUrls = [];
  const xmlCache = new Map();
  const relsCache = new Map();
  const themeCache = new Map();

  const loadXml = async (path) => {
    if (!path || !zip.file(path)) return null;
    if (xmlCache.has(path)) return xmlCache.get(path);
    const doc = parser.parseFromString(await zip.file(path).async("string"), "application/xml");
    xmlCache.set(path, doc);
    return doc;
  };

  const loadRels = async (path) => {
    if (!path) return new Map();
    if (relsCache.has(path)) return relsCache.get(path);
    const map = await parseRelsFile(zip, path, parser);
    relsCache.set(path, map);
    return map;
  };

  const loadImageByPath = async (imgPath) => {
    if (!options.loadImages || !imgPath || !zip.file(imgPath)) return null;
    if (imageUrlCache.has(imgPath)) return imageUrlCache.get(imgPath);
    const ext = (imgPath.split(".").pop() || "").toLowerCase();
    const mime = IMAGE_MIME_MAP[ext];
    if (!mime) return null;
    try {
      const imgBytes = await zip.file(imgPath).async("uint8array");
      const url = URL.createObjectURL(new Blob([imgBytes], { type: mime }));
      imageUrlCache.set(imgPath, url);
      blobUrls.push(url);
      return url;
    } catch (e) {
      return null;
    }
  };

  const loadImageByRelId = async (rId, rels) => {
    if (!rId || !rels || !rels.has(rId)) return null;
    return await loadImageByPath(rels.get(rId).target);
  };

  const slides = [];
  const indexedBlocks = [];

  for (let idx = 0; idx < slideEntries.length; idx++) {
    const slideNum = idx + 1;
    const slidePath = slideEntries[idx].path;
    const slideDoc = await loadXml(slidePath);
    if (!slideDoc) continue;
    const slideRels = await loadRels(slidePath);

    // 1. Tìm Slide Layout & Slide Master & Theme
    let layoutPath = null, masterPath = null, themePath = null, notesPath = null;
    slideRels.forEach(rel => {
      if (rel.type.includes("slidelayout")) layoutPath = rel.target;
      if (rel.type.includes("notesslide")) notesPath = rel.target;
    });

    const layoutDoc = layoutPath ? await loadXml(layoutPath) : null;
    const layoutRels = layoutPath ? await loadRels(layoutPath) : new Map();
    layoutRels.forEach(rel => {
      if (rel.type.includes("slidemaster")) masterPath = rel.target;
    });

    const masterDoc = masterPath ? await loadXml(masterPath) : null;
    const masterRels = masterPath ? await loadRels(masterPath) : new Map();
    masterRels.forEach(rel => {
      if (rel.type.includes("theme")) themePath = rel.target;
    });
    if (!themePath && zip.file("ppt/theme/theme1.xml")) themePath = "ppt/theme/theme1.xml";

    if (!themeCache.has(themePath || "default")) {
      themeCache.set(themePath || "default", await parseThemeColors(zip, themePath, parser));
    }
    const { colors: themeColors } = themeCache.get(themePath || "default");

    // Tính bảng ánh xạ màu (Master clrMap -> Layout clrMapOvr -> Slide clrMapOvr)
    const masterClrMapEl = masterDoc ? getElementsByLocalName(masterDoc, "clrMap")[0] : null;
    let clrMap = parseClrMapAttributes(masterClrMapEl, DEFAULT_CLR_MAP);
    if (layoutDoc) clrMap = parseColorMapOverride(layoutDoc, clrMap);
    clrMap = parseColorMapOverride(slideDoc, clrMap);

    const ctx = {
      themeColors, clrMap, loadImages: options.loadImages, loadImageByRelId,
      slideCx, slideCy, logicalW, logicalH, ptToPx
    };

    // 2. Xác định màu/ảnh nền thật của Slide (Slide -> Layout -> Master -> Trắng)
    const bgInfo =
      (await resolveBackgroundCss(slideDoc, slideRels, ctx)) ||
      (layoutDoc ? await resolveBackgroundCss(layoutDoc, layoutRels, ctx) : null) ||
      (masterDoc ? await resolveBackgroundCss(masterDoc, masterRels, ctx) : null) ||
      { type: "solid", css: `#${themeColors[clrMap.bg1] || "FFFFFF"}`, baseColor: `#${themeColors[clrMap.bg1] || "FFFFFF"}` };

    const slideIsDark = isColorDark(bgInfo.baseColor || bgInfo.css);
    const defaultTextColor = slideIsDark ? "#FFFFFF" : `#${themeColors[clrMap.tx1] || "1E293B"}`;

    // 3. Bản đồ Placeholder kế thừa tọa độ & kiểu chữ từ Layout & Master
    const layoutPhMap = extractPlaceholdersMap(layoutDoc);
    const masterPhMap = extractPlaceholdersMap(masterDoc);
    const masterTxStyles = masterDoc ? getElementsByLocalName(masterDoc, "txStyles")[0] : null;

    const elements = [];
    const slidePlainLines = [];

    // Hàm đệ quy dựng từng phần tử (Shape, Picture, Table, Chart, SmartArt, Group)
    const collectElementsFromTree = async (treeNode, rels, isFromMasterOrLayout, grpTransform = null) => {
      if (!treeNode || !treeNode.childNodes) return;

      const mapBox = (xf) => {
        if (!xf) return null;
        let x = xf.x, y = xf.y, cx = xf.cx, cy = xf.cy;
        if (grpTransform) {
          const sx = grpTransform.cx / Math.max(1, grpTransform.chCx);
          const sy = grpTransform.cy / Math.max(1, grpTransform.chCy);
          x = grpTransform.x + (x - grpTransform.chX) * sx;
          y = grpTransform.y + (y - grpTransform.chY) * sy;
          cx = cx * sx;
          cy = cy * sy;
        }
        return {
          left: Number(((x / slideCx) * logicalW).toFixed(1)),
          top: Number(((y / slideCy) * logicalH).toFixed(1)),
          width: Number(((cx / slideCx) * logicalW).toFixed(1)),
          height: Number(((cy / slideCy) * logicalH).toFixed(1)),
          rot: xf.rot || 0
        };
      };

      for (let i = 0; i < treeNode.childNodes.length; i++) {
        const node = treeNode.childNodes[i];
        if (node.nodeType !== 1) continue;
        const tag = node.localName;

        // A. NHÓM ĐỐI TƯỢNG (<p:grpSp>)
        if (tag === "grpSp") {
          const grpSpPr = getFirstDirectChild(node, "grpSpPr");
          const xf = readXfrm(grpSpPr);
          let nextGrp = grpTransform;
          if (xf) {
            if (grpTransform) {
              const sx = grpTransform.cx / Math.max(1, grpTransform.chCx);
              const sy = grpTransform.cy / Math.max(1, grpTransform.chCy);
              nextGrp = {
                x: grpTransform.x + (xf.x - grpTransform.chX) * sx,
                y: grpTransform.y + (xf.y - grpTransform.chY) * sy,
                cx: xf.cx * sx, cy: xf.cy * sy,
                chX: xf.chX, chY: xf.chY, chCx: xf.chCx, chCy: xf.chCy
              };
            } else {
              nextGrp = xf;
            }
          }
          await collectElementsFromTree(node, rels, isFromMasterOrLayout, nextGrp);
          continue;
        }

        // B. HÌNH ẢNH / LOGO (<p:pic>)
        if (tag === "pic") {
          const spPr = getFirstDirectChild(node, "spPr");
          const box = mapBox(readXfrm(spPr));
          if (!box || box.width < 2 || box.height < 2) continue;

          const blipFill = getFirstDirectChild(node, "blipFill");
          const blip = blipFill ? getFirstDirectChild(blipFill, "blip") : null;
          let rId = null;
          if (blip) {
            // Ưu tiên bản SVG sắc nét nếu có trong blip/extLst
            const svgBlip = getElementsByLocalName(blip, "svgBlip")[0];
            rId = (svgBlip && getAttr(svgBlip, "r:embed")) || getAttr(blip, "r:embed");
          }
          const url = rId ? await loadImageByRelId(rId, rels) : null;
          if (url) {
            elements.push({ kind: "image", box, url });
          }
          continue;
        }

        // C. HÌNH KHỐI & KHUNG CHỮ (<p:sp>)
        if (tag === "sp") {
          const ph = getPlaceholderInfo(node);
          // Trên Master & Layout: bỏ qua các khung Placeholder mẫu ("Click to edit..."), chỉ vẽ hình trang trí/logo
          if (isFromMasterOrLayout && ph) continue;

          const { layoutInfo, masterInfo } = lookupPlaceholderInherited(ph, layoutPhMap, masterPhMap);
          const spPr = getFirstDirectChild(node, "spPr");
          const ownXfrm = readXfrm(spPr);
          const inheritedXfrm = ownXfrm || layoutInfo?.xfrm || masterInfo?.xfrm;
          const box = mapBox(inheritedXfrm);

          const fillObj =
            (await resolveFillCss(spPr, { ...ctx, rels })) ||
            (layoutInfo?.spPr ? await resolveFillCss(layoutInfo.spPr, { ...ctx, rels: layoutRels }) : null) ||
            null;

          const ln = spPr ? getFirstDirectChild(spPr, "ln") : null;
          let borderCss = "";
          if (ln && !getFirstDirectChild(ln, "noFill")) {
            const lnSolid = getFirstDirectChild(ln, "solidFill");
            const lnCol = lnSolid ? resolveColorNode(lnSolid, themeColors, clrMap) : null;
            const lnW = Math.max(1, Math.round((parseInt(getAttr(ln, "w") || "12700", 10) / slideCx) * logicalW));
            if (lnCol) borderCss = `${lnW}px solid ${lnCol}`;
          }

          const prstGeom = spPr ? getFirstDirectChild(spPr, "prstGeom") : null;
          const geomType = prstGeom ? (getAttr(prstGeom, "prst") || "rect") : "rect";

          const txBody = getFirstDirectChild(node, "txBody");
          const bodyPr = txBody ? getFirstDirectChild(txBody, "bodyPr") : null;
          const lstStyle = txBody ? getFirstDirectChild(txBody, "lstStyle") : null;
          const anchor = getAttr(bodyPr, "anchor") || getAttr(layoutInfo?.bodyPr, "anchor") || "t";

          // Xác định nhánh style mặc định từ Slide Master (titleStyle / bodyStyle / otherStyle)
          let masterStyleBranch = null;
          if (masterTxStyles) {
            if (ph && (ph.type === "title" || ph.type === "ctrtitle")) {
              masterStyleBranch = getFirstDirectChild(masterTxStyles, "titleStyle");
            } else if (ph) {
              masterStyleBranch = getFirstDirectChild(masterTxStyles, "bodyStyle");
            } else {
              masterStyleBranch = getFirstDirectChild(masterTxStyles, "otherStyle");
            }
          }

          const shapeBgColor = (fillObj && fillObj.type !== "none") ? (fillObj.baseColor || fillObj.css) : (bgInfo.baseColor || bgInfo.css);
          const shapeHasDarkBg = isColorDark(shapeBgColor);

          const paragraphs = [];
          if (txBody) {
            const pNodes = getDirectChildrenByLocalName(txBody, "p");
            pNodes.forEach(pNode => {
              const pPr = getFirstDirectChild(pNode, "pPr");
              const lvl = parseInt(getAttr(pPr, "lvl") || "0", 10) || 0;

              const mStyle = readLevelStyle(masterStyleBranch, lvl, themeColors, clrMap);
              const mpStyle = readLevelStyle(masterInfo?.lstStyle, lvl, themeColors, clrMap);
              const lpStyle = readLevelStyle(layoutInfo?.lstStyle, lvl, themeColors, clrMap);
              const spStyle = readLevelStyle(lstStyle, lvl, themeColors, clrMap);

              const pDefRPr = pPr ? getFirstDirectChild(pPr, "defRPr") : null;
              const pAlign = getAttr(pPr, "algn") || spStyle.align || lpStyle.align || mpStyle.align || mStyle.align || (ph?.type === "ctrtitle" ? "ctr" : "l");

              const pBuNone = pPr ? Boolean(getFirstDirectChild(pPr, "buNone")) : false;
              const pBuChar = pPr ? getFirstDirectChild(pPr, "buChar") : null;
              const pBuAuto = pPr ? getFirstDirectChild(pPr, "buAutoNum") : null;
              const inheritedBullet = spStyle.hasBullet ?? lpStyle.hasBullet ?? mpStyle.hasBullet ?? mStyle.hasBullet ?? false;
              const showBullet = pBuNone ? false : (pBuChar || pBuAuto ? true : inheritedBullet);
              const bulletChar = (pBuChar && getAttr(pBuChar, "char")) || spStyle.bulletChar || lpStyle.bulletChar || mpStyle.bulletChar || mStyle.bulletChar || "•";

              const baseFontSizePt =
                (pDefRPr && getAttr(pDefRPr, "sz") ? parseInt(getAttr(pDefRPr, "sz"), 10) / 100 : null) ||
                spStyle.fontSizePt || lpStyle.fontSizePt || mpStyle.fontSizePt || mStyle.fontSizePt ||
                (ph?.type === "title" || ph?.type === "ctrtitle" ? 32 : (ph?.type === "subtitle" ? 20 : 18));

              const baseBold =
                (pDefRPr && getAttr(pDefRPr, "b") !== null ? getAttr(pDefRPr, "b") === "1" : null) ??
                spStyle.bold ?? lpStyle.bold ?? mpStyle.bold ?? mStyle.bold ??
                (ph?.type === "title" || ph?.type === "ctrtitle");

              const baseItalic =
                (pDefRPr && getAttr(pDefRPr, "i") !== null ? getAttr(pDefRPr, "i") === "1" : null) ??
                spStyle.italic ?? lpStyle.italic ?? mpStyle.italic ?? mStyle.italic ?? false;

              let baseColor =
                (pDefRPr && getFirstDirectChild(pDefRPr, "solidFill") ? resolveColorNode(getFirstDirectChild(pDefRPr, "solidFill"), themeColors, clrMap) : null) ||
                spStyle.color || lpStyle.color || mpStyle.color || mStyle.color ||
                (shapeHasDarkBg ? "#FFFFFF" : defaultTextColor);

              // Tự động chống tàng hình chữ (ví dụ chữ đen trên nền đỏ/đen đậm hoặc chữ trắng trên nền trắng)
              if (shapeHasDarkBg && isColorDark(baseColor)) baseColor = "#FFFFFF";
              if (!shapeHasDarkBg && baseColor.toLowerCase() === "#ffffff") baseColor = "#1E293B";

              const runs = [];
              let pPlain = "";
              for (let c = 0; c < pNode.childNodes.length; c++) {
                const ch = pNode.childNodes[c];
                if (ch.nodeType !== 1) continue;
                if (ch.localName === "r" || ch.localName === "fld") {
                  const tNode = getFirstDirectChild(ch, "t");
                  const txt = cleanAndNormalizeVietnameseText(tNode?.textContent || "");
                  if (!txt) continue;
                  pPlain += txt;
                  const rPr = getFirstDirectChild(ch, "rPr");
                  const rSz = rPr && getAttr(rPr, "sz") ? parseInt(getAttr(rPr, "sz"), 10) / 100 : baseFontSizePt;
                  const rBold = (rPr && getAttr(rPr, "b") !== null) ? (getAttr(rPr, "b") === "1") : baseBold;
                  const rItalic = (rPr && getAttr(rPr, "i") !== null) ? (getAttr(rPr, "i") === "1") : baseItalic;
                  const rUnderline = (rPr && getAttr(rPr, "u") && getAttr(rPr, "u") !== "none");
                  const rSolid = rPr ? getFirstDirectChild(rPr, "solidFill") : null;
                  let rColor = (rSolid ? resolveColorNode(rSolid, themeColors, clrMap) : null) || baseColor;
                  if (shapeHasDarkBg && isColorDark(rColor)) rColor = "#FFFFFF";

                  runs.push({
                    text: txt,
                    fontSizePx: Math.max(10, ptToPx(rSz)),
                    bold: Boolean(rBold),
                    italic: Boolean(rItalic),
                    underline: Boolean(rUnderline),
                    color: rColor
                  });
                } else if (ch.localName === "br") {
                  runs.push({ isBr: true });
                  pPlain += "\n";
                }
              }

              const trimmedPlain = pPlain.trim();
              if (trimmedPlain) {
                if (!isFromMasterOrLayout && !(ph?.type === "sldnum" && /^\d+$/.test(trimmedPlain))) {
                  slidePlainLines.push(trimmedPlain);
                }
                paragraphs.push({
                  lvl, align: pAlign, showBullet, bulletChar, runs
                });
              }
            });
          }

          if (box && (paragraphs.length > 0 || (fillObj && fillObj.type !== "none") || borderCss)) {
            elements.push({
              kind: "shape",
              box,
              geomType,
              fillCss: fillObj && fillObj.type !== "none" ? fillObj.css : "transparent",
              borderCss,
              anchor,
              paragraphs
            });
          }
          continue;
        }

        // D. ĐƯỜNG KẺ / MŨI TÊN (<p:cxnSp>)
        if (tag === "cxnSp") {
          const spPr = getFirstDirectChild(node, "spPr");
          const box = mapBox(readXfrm(spPr));
          const ln = spPr ? getFirstDirectChild(spPr, "ln") : null;
          const lnSolid = ln ? getFirstDirectChild(ln, "solidFill") : null;
          const lnCol = lnSolid ? resolveColorNode(lnSolid, themeColors, clrMap) : `#${themeColors.accent1 || "94A3B8"}`;
          const lnW = Math.max(1.5, Math.round((parseInt(getAttr(ln, "w") || "12700", 10) / slideCx) * logicalW));
          if (box && (box.width > 1 || box.height > 1)) {
            elements.push({ kind: "line", box, color: lnCol, strokeW: lnW });
          }
          continue;
        }

        // E. BẢNG BIỂU, BIỂU ĐỒ & SMARTART (<p:graphicFrame>)
        if (tag === "graphicFrame" && !isFromMasterOrLayout) {
          const box = mapBox(readXfrm(node));
          if (!box) continue;

          // E1. BẢNG BIỂU (<a:tbl>)
          const tblNode = getElementsByLocalName(node, "tbl")[0];
          if (tblNode) {
            const tblPr = getFirstDirectChild(tblNode, "tblPr");
            const firstRowFlag = getAttr(tblPr, "firstRow") !== "0";
            const bandRowFlag = getAttr(tblPr, "bandRow") !== "0";
            const accentHex = `#${themeColors.accent1 || "A51C30"}`;

            const gridCols = getElementsByLocalName(tblNode, "gridCol").map(c => parseInt(getAttr(c, "w") || "1", 10));
            const totalGridW = gridCols.reduce((a, b) => a + b, 0) || 1;
            const colWidthsPct = gridCols.map(w => `${((w / totalGridW) * 100).toFixed(2)}%`);

            const rows = [];
            getDirectChildrenByLocalName(tblNode, "tr").forEach((tr, rIdx) => {
              const cells = [];
              const rowPlain = [];
              getDirectChildrenByLocalName(tr, "tc").forEach((tc) => {
                if (getAttr(tc, "hMerge") === "1" || getAttr(tc, "vMerge") === "1") return;
                const colSpan = parseInt(getAttr(tc, "gridSpan") || "1", 10);
                const rowSpan = parseInt(getAttr(tc, "rowSpan") || "1", 10);
                const tcPr = getFirstDirectChild(tc, "tcPr");
                const tcSolid = tcPr ? getFirstDirectChild(tcPr, "solidFill") : null;
                let bgCss = tcSolid ? resolveColorNode(tcSolid, themeColors, clrMap) : null;

                if (!bgCss) {
                  if (firstRowFlag && rIdx === 0) bgCss = accentHex;
                  else if (bandRowFlag && rIdx % 2 === 1) bgCss = "#F1F5F9";
                  else bgCss = "#FFFFFF";
                }

                const cellDark = isColorDark(bgCss);
                const cellPs = getElementsByLocalName(tc, "p");
                const cellTextLines = [];
                let cellColor = cellDark ? "#FFFFFF" : "#1E293B";
                let cellBold = (firstRowFlag && rIdx === 0);

                cellPs.forEach(p => {
                  const tNodes = getElementsByLocalName(p, "t");
                  const line = cleanAndNormalizeVietnameseText(tNodes.map(n => n.textContent || "").join("")).trim();
                  if (line) cellTextLines.push(line);
                  const rPr = getElementsByLocalName(p, "rPr")[0];
                  if (rPr) {
                    const rSolid = getFirstDirectChild(rPr, "solidFill");
                    const col = rSolid ? resolveColorNode(rSolid, themeColors, clrMap) : null;
                    if (col && !(cellDark && isColorDark(col))) cellColor = col;
                    if (getAttr(rPr, "b") === "1") cellBold = true;
                  }
                });

                const cellText = cellTextLines.join("\n");
                if (cellText) rowPlain.push(cellText.replace(/\n+/g, " "));
                cells.push({ text: cellText, bgCss, color: cellColor, bold: cellBold, colSpan, rowSpan });
              });
              if (rowPlain.length > 0) slidePlainLines.push(rowPlain.join(" | "));
              if (cells.length > 0) rows.push(cells);
            });

            if (rows.length > 0) {
              elements.push({ kind: "table", box, colWidthsPct, rows });
            }
            continue;
          }

          // E2. BIỂU ĐỒ (<c:chart>)
          const chartRef = getElementsByLocalName(node, "chart")[0];
          if (chartRef) {
            const rId = getAttr(chartRef, "r:id");
            const chartRel = rId && rels.has(rId) ? rels.get(rId) : null;
            if (chartRel) {
              const chartDoc = await loadXml(chartRel.target);
              const { html, plainText } = parseAndRenderChartSvg(chartDoc, themeColors, clrMap);
              if (plainText) slidePlainLines.push(plainText);
              if (html) elements.push({ kind: "chart", box, svgHtml: html });
            }
            continue;
          }

          // E3. SMARTART DIAGRAM (<dgm:relIds>)
          const dgmRelIds = getElementsByLocalName(node, "relIds")[0];
          if (dgmRelIds) {
            const dmId = getAttr(dgmRelIds, "r:dm");
            const dmRel = dmId && rels.has(dmId) ? rels.get(dmId) : null;
            if (dmRel) {
              const dmDoc = await loadXml(dmRel.target);
              const items = getElementsByLocalName(dmDoc, "t")
                .map(n => cleanAndNormalizeVietnameseText(n.textContent || "").trim())
                .filter(Boolean);
              const uniqueItems = [...new Set(items)];
              if (uniqueItems.length > 0) {
                slidePlainLines.push(uniqueItems.join(" • "));
                elements.push({ kind: "smartart", box, items: uniqueItems, accent: `#${themeColors.accent1 || "A51C30"}` });
              }
            }
          }
        }
      }
    };

    // Kiểm tra cờ ẩn phần tử Master (showMasterSp="0")
    const layoutShowMaster = !layoutDoc || getAttr(layoutDoc.documentElement, "showMasterSp") !== "0";
    const slideShowMaster = getAttr(slideDoc.documentElement, "showMasterSp") !== "0";

    // Thứ tự dựng lớp chuẩn PowerPoint: Master (nếu cho phép) -> Layout -> Slide
    if (masterDoc && layoutShowMaster && slideShowMaster) {
      const mTree = getElementsByLocalName(masterDoc, "spTree")[0];
      await collectElementsFromTree(mTree, masterRels, true);
    }
    if (layoutDoc) {
      const lTree = getElementsByLocalName(layoutDoc, "spTree")[0];
      await collectElementsFromTree(lTree, layoutRels, true);
    }
    const sTree = getElementsByLocalName(slideDoc, "spTree")[0];
    await collectElementsFromTree(sTree, slideRels, false);

    // 4. Đọc Ghi chú diễn giả (Speaker Notes)
    let notesText = "";
    if (notesPath && zip.file(notesPath)) {
      try {
        const notesDoc = await loadXml(notesPath);
        const noteLines = getElementsByLocalName(notesDoc, "p")
          .map(p => cleanAndNormalizeVietnameseText(getElementsByLocalName(p, "t").map(n => n.textContent || "").join("")).trim())
          .filter(l => l && !/^\d+$/.test(l));
        notesText = noteLines.join("\n").trim();
      } catch (e) {}
    }

    if (notesText) slidePlainLines.push(`Ghi chú Slide: ${notesText}`);
    const slidePlainText = slidePlainLines.join("\n").trim();
    indexedBlocks.push(`[Trang ${slideNum}]\n${slidePlainText || `(Slide ${slideNum})`}`);

    slides.push({
      slideNum,
      logicalW,
      logicalH,
      backgroundCss: bgInfo.css,
      elements,
      notes: notesText,
      plainText: slidePlainText
    });
  }

  return {
    totalSlides: slides.length,
    logicalW,
    logicalH,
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

// 3. Dựng giao diện từng Slide PowerPoint CHUẨN TỌA ĐỘ GỐC (co giãn hoàn hảo PC & Mobile)
function renderSlideElementHtml(el, kw1, kw2) {
  const { left, top, width, height, rot } = el.box;
  const rotStyle = rot ? `transform: rotate(${rot}deg); transform-origin: center center;` : "";
  const basePos = `position:absolute; left:${left}px; top:${top}px; width:${width}px; height:${height}px; ${rotStyle} box-sizing:border-box;`;

  if (el.kind === "image") {
    return `<div style="${basePos} pointer-events:none; overflow:hidden;"><img src="${el.url}" style="width:100%; height:100%; object-fit:contain; display:block;" /></div>`;
  }

  if (el.kind === "line") {
    const isHorizontal = width >= height;
    const styleLine = isHorizontal
      ? `border-top:${el.strokeW}px solid ${el.color}; height:${Math.max(2, height)}px;`
      : `border-left:${el.strokeW}px solid ${el.color}; width:${Math.max(2, width)}px;`;
    return `<div style="${basePos} ${styleLine} pointer-events:none;"></div>`;
  }

  if (el.kind === "chart") {
    return `<div style="${basePos} background:rgba(255,255,255,0.92); border-radius:4px; padding:4px; overflow:hidden;">${el.svgHtml}</div>`;
  }

  if (el.kind === "smartart") {
    const cols = Math.min(3, Math.max(1, el.items.length));
    return `
      <div style="${basePos} display:grid; grid-template-columns:repeat(${cols}, 1fr); gap:8px; align-content:center; padding:6px; overflow:auto;">
        ${el.items.map(it => `
          <div style="background:${el.accent}; color:#FFFFFF; border-radius:8px; padding:10px; font-size:13px; font-weight:700; display:flex; align-items:center; justify-content:center; text-align:center; line-height:1.35;">
            ${highlightBothKeywordsInPlainText(it, kw1, kw2, true)}
          </div>
        `).join("")}
      </div>`;
  }

  if (el.kind === "table") {
    return `
      <div style="${basePos} overflow:auto;">
        <table style="width:100%; height:100%; border-collapse:collapse; table-layout:fixed; font-size:12px;">
          ${el.colWidthsPct.length > 0 ? `<colgroup>${el.colWidthsPct.map(w => `<col style="width:${w};"/>`).join("")}</colgroup>` : ""}
          ${el.rows.map(row => `
            <tr>
              ${row.map(c => `
                <td colspan="${c.colSpan}" rowspan="${c.rowSpan}" style="background:${c.bgCss}; color:${c.color}; font-weight:${c.bold ? 700 : 400}; border:1px solid #CBD5E1; padding:4px 7px; vertical-align:middle; word-break:break-word; white-space:pre-wrap; line-height:1.3;">
                  ${highlightBothKeywordsInPlainText(c.text, kw1, kw2, true)}
                </td>
              `).join("")}
            </tr>
          `).join("")}
        </table>
      </div>`;
  }

  if (el.kind === "shape") {
    const radius = el.geomType === "ellipse" ? "50%" : (el.geomType === "roundRect" ? "10px" : "0");
    const justify = el.anchor === "ctr" ? "center" : (el.anchor === "b" ? "flex-end" : "flex-start");
    const alignMap = { l: "left", ctr: "center", r: "right", just: "justify" };

    const parasHtml = el.paragraphs.map(p => {
      const padLeft = (p.lvl * 18) + (p.showBullet ? 16 : 0);
      const textAlign = alignMap[p.align] || "left";
      const runsHtml = p.runs.map(r => {
        if (r.isBr) return "<br/>";
        return `<span style="font-size:${r.fontSizePx}px; font-weight:${r.bold ? 700 : 400}; font-style:${r.italic ? 'italic' : 'normal'}; text-decoration:${r.underline ? 'underline' : 'none'}; color:${r.color};">${highlightBothKeywordsInPlainText(r.text, kw1, kw2, true)}</span>`;
      }).join("");

      const bulletHtml = p.showBullet
        ? `<span style="position:absolute; left:${p.lvl * 18}px; top:0; color:${p.runs[0]?.color || '#1E293B'}; font-size:${p.runs[0]?.fontSizePx || 14}px;">${escapeHtml(p.bulletChar)}</span>`
        : "";

      return `<div style="position:relative; padding-left:${padLeft}px; text-align:${textAlign}; line-height:1.3; margin-bottom:4px; word-break:break-word;">${bulletHtml}${runsHtml}</div>`;
    }).join("");

    return `
      <div style="${basePos} background:${el.fillCss}; ${el.borderCss ? `border:${el.borderCss};` : ""} border-radius:${radius}; padding:4px 8px; display:flex; flex-direction:column; justify-content:${justify}; overflow:visible;">
        ${parasHtml}
      </div>`;
  }

  return "";
}

export function renderPptxSlidesToWrapper(wrapperEl, parsedPptx, kw1 = "", kw2 = "") {
  if (!wrapperEl || !parsedPptx) return [];
  wrapperEl.innerHTML = "";
  const total = parsedPptx.totalSlides || 0;
  const createdSlots = [];

  if (total === 0) {
    wrapperEl.innerHTML = `<div class="bg-white text-slate-600 text-xs sm:text-sm p-8 rounded-xl shadow text-center">Không tìm thấy Slide nào trong tệp PowerPoint này.</div>`;
    return [];
  }

  const updateStageScale = (hostEl, stageEl, logW, logH) => {
    const availW = Math.max(260, hostEl.clientWidth || Math.min(960, window.innerWidth - 24));
    const scale = availW / logW;
    hostEl.style.height = `${Math.round(logH * scale)}px`;
    stageEl.style.transform = `scale(${scale})`;
  };

  parsedPptx.slides.forEach(slide => {
    const slot = document.createElement("div");
    slot.id = `pdf-page-slot-${slide.slideNum}`;
    slot.dataset.pageNum = String(slide.slideNum);
    slot.dataset.isSlideSlot = "true";
    slot.className = "pdf-page-slot relative w-full max-w-[960px] rounded-lg shadow-2xl border border-slate-600/80 overflow-hidden mx-auto shrink-0 select-text bg-slate-900";

    const elementsHtml = slide.elements.map(el => renderSlideElementHtml(el, kw1, kw2)).join("");

    const notesBarHtml = slide.notes
      ? `<div class="relative z-[2] bg-amber-50 border-t border-amber-200 px-3.5 py-2 text-xs text-amber-950 space-y-0.5">
          <div class="font-bold text-[10px] text-amber-800 uppercase tracking-wide">📝 Ghi chú diễn giả (Speaker Notes):</div>
          <div class="whitespace-pre-wrap leading-relaxed">${highlightBothKeywordsInPlainText(slide.notes, kw1, kw2, true)}</div>
        </div>`
      : "";

    slot.innerHTML = `
      <div class="pptx-stage-host relative w-full overflow-hidden" style="height:${slide.logicalH}px;">
        <div class="pptx-stage-canvas" style="position:absolute; left:0; top:0; width:${slide.logicalW}px; height:${slide.logicalH}px; transform-origin:0 0; background:${slide.backgroundCss}; font-family:'Plus Jakarta Sans', Arial, sans-serif; overflow:hidden;">
          ${elementsHtml}
        </div>
        <span class="bg-slate-950/75 text-amber-300 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded shadow pointer-events-none absolute bottom-2 right-2 z-[15]">Slide ${slide.slideNum} / ${total}</span>
      </div>
      ${notesBarHtml}
      <canvas class="pdf-drawing-canvas block absolute inset-0 z-[16]"></canvas>`;

    wrapperEl.appendChild(slot);

    const hostEl = slot.querySelector(".pptx-stage-host");
    const stageEl = slot.querySelector(".pptx-stage-canvas");
    if (hostEl && stageEl) {
      updateStageScale(hostEl, stageEl, slide.logicalW, slide.logicalH);
      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
          updateStageScale(hostEl, stageEl, slide.logicalW, slide.logicalH);
        });
        ro.observe(hostEl);
      }
    }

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
      const id = getAttr(rel, "Id");
      if (id) relMap.set(id, rel);
    });

    const sldIds = getElementsByLocalName(presDoc, "sldId");
    const removedPartPaths = [];

    sldIds.forEach((sNode, idx) => {
      const slideNum = idx + 1;
      if (!keepSet.has(slideNum)) {
        const rId = getAttr(sNode, "r:id");
        if (sNode.parentNode) sNode.parentNode.removeChild(sNode);
        if (rId && relMap.has(rId)) {
          const relEl = relMap.get(rId);
          const target = getAttr(relEl, "Target") || "";
          const fullPath = resolveZipRelativePath("ppt/presentation.xml", target);
          if (fullPath) removedPartPaths.push(fullPath);
          if (relEl.parentNode) relEl.parentNode.removeChild(relEl);
        }
      }
    });

    const ctFile = zip.file("[Content_Types].xml");
    let ctDoc = ctFile ? parser.parseFromString(await ctFile.async("string"), "application/xml") : null;

    removedPartPaths.forEach(slidePath => {
      zip.remove(slidePath);
      const relsPath = slidePath.replace(/^ppt\/slides\/(.+)$/i, "ppt/slides/_rels/$1.rels");
      zip.remove(relsPath);
      if (ctDoc) {
        const overrides = getElementsByLocalName(ctDoc, "Override");
        overrides.forEach(ov => {
          if ((getAttr(ov, "PartName") || "").toLowerCase() === `/${slidePath.toLowerCase()}`) {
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
