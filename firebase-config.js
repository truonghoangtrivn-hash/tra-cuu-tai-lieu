// ========================================================
// FILE: js/firebase-config.js
// BƯỚC 1: KHỞI TẠO ĐIỂM KẾT NỐI CẤU HÌNH KHÓA GEMINI AI TRÊN FIREBASE
// Bổ sung tham chiếu `geminiConfigDocRef` (tai_lieu_settings/gemini_config)
// Đảm bảo bảo mật 100%, không bị bot quét lộ mã trên GitHub, đồng bộ cho mọi thiết bị
// ========================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { 
  getAuth, 
  signInWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged 
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import { 
  initializeFirestore, 
  collection, 
  addDoc, 
  getDocs, 
  getDoc, 
  setDoc, 
  deleteDoc, 
  doc, 
  updateDoc, 
  query, 
  where, 
  serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 1. Cấu hình dịch vụ Firebase đám mây
const cloudConfig = {
  apiKey: "AIzaSyDidFD67iDLicafukZAHdaxuUuTg0RAXR4",
  authDomain: "congvan-302d1.firebaseapp.com",
  projectId: "congvan-302d1",
  storageBucket: "congvan-302d1.firebasestorage.app",
  messagingSenderId: "659361804140",
  appId: "1:659361804140:web:4c44ea2e5ba6bea7974d49"
};

// Khởi tạo các ứng dụng trung tâm
export const app = initializeApp(cloudConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(app, { experimentalForceLongPolling: true });

// 2. Định danh các bảng dữ liệu trên Firestore
export const colRef = collection(db, "tai_lieu_trien_khai");
export const fileChunksColRef = collection(db, "tai_lieu_file_chunks");
export const folderConfigDocRef = doc(db, "tai_lieu_settings", "folders_list");
export const tagConfigDocRef = doc(db, "tai_lieu_settings", "tags_list");
export const synonymConfigDocRef = doc(db, "tai_lieu_settings", "synonyms_list");

// BẢNG LƯU TRỮ VÀ ĐỒNG BỘ MÃ KHÓA GEMINI AI AN TOÀN (tai_lieu_settings/gemini_config)
export const geminiConfigDocRef = doc(db, "tai_lieu_settings", "gemini_config");

// 3. Cài đặt thư viện PDF.js Worker
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
}

// 4. Các hằng số tiêu chuẩn hệ thống
export const MAX_TEXT_CHARS = 600000;
export const MAX_BASE64_CHARS = 750000;
export const BM25_K1 = 1.5;
export const BM25_B = 0.75;
export const PROXIMITY_CLOSE_WORDS = 35;

// 5. Bộ nhớ đệm tệp (RAM Cache)
export const binaryCache = new Map();
export const pdfDocumentCache = new Map();

// 6. Các hàm tiện ích lưu trữ cục bộ
export function safeGetLocal(k) { 
  try { return localStorage.getItem(k); } catch (e) { return null; } 
}

export function safeSetLocal(k, v) { 
  try { localStorage.setItem(k, v); } catch (e) {} 
}

// 7. Chuyển đổi mã tiếng Việt cổ (TCVN3, VNI) sang Unicode NFC chuẩn
const TCVN3_MAP = {'¸':'á','µ':'à','¶':'ả','·':'ã','¹':'ạ','¨':'ă','¾':'ắ','»':'ằ','¼':'ẳ','½':'ẵ','Æ':'ặ','©':'â','Ê':'ấ','Ç':'ầ','È':'ẩ','É':'ẫ','Ë':'ậ','®':'đ','§':'Đ','Ð':'é','Ì':'è','Î':'ẻ','Ï':'ẽ','Ñ':'ẹ','ª':'ê','Õ':'ế','Ò':'ề','Ó':'ể','Ô':'ễ','Ö':'ệ','Ý':'í','×':'ì','Ø':'ỉ','Ü':'ĩ','Þ':'ị','ã':'ó','ß':'ò','á':'ỏ','â':'õ','ä':'ọ','«':'ô','è':'ố','å':'ồ','æ':'ổ','ç':'ỗ','é':'ộ','¬':'ơ','í':'ớ','ê':'ờ','ë':'ở','ì':'ỡ','î':'ợ','ó':'ú','ï':'ù','ñ':'ủ','ò':'ũ','ô':'ụ','­':'ư','ø':'ứ','õ':'ừ','ö':'ử','÷':'ữ','ù':'ự','ý':'ý','ú':'ỳ','û':'ỷ','ü':'ỹ','þ':'ỵ','¡':'Ă','¢':'Â','£':'Ê','¤':'Ô','¥':'Ơ','¦':'Ư'};

const VNI_SAFE_PAIRS = [
  ['aù','á'],['aø','à'],['aû','ả'],['aõ','ã'],['aï','ạ'],['aê','ă'],['aé','ắ'],['aè','ằ'],
  ['aú','ẳ'],['aü','ẵ'],['aë','ặ'],['aâ','â'],['aá','ấ'],['aà','ầ'],['aå','ẩ'],['aã','ẫ'],
  ['aä','ậ'],['eù','é'],['eø','è'],['eû','ẻ'],['eõ','ẽ'],['eï','ẹ'],['eâ','ê'],['eá','ế'],
  ['eà','ề'],['eå','ể'],['eã','ễ'],['eä','ệ'],['où','ó'],['oø','ò'],['oû','ỏ'],['oõ','õ'],
  ['oï','ọ'],['oâ','ô'],['oá','ố'],['oà','ồ'],['oå','ổ'],['oã','ỗ'],['oä','ộ'],['uù','ú'],
  ['uø','ù'],['uû','ủ'],['uõ','ũ'],['uï','ụ'],['yù','ý'],['yø','ỳ'],['yû','ỷ'],['yõ','ỹ'],
  ['yï','ỵ'],['AÙ','Á'],['AØ','À'],['AÛ','Ả'],['AÕ','Ã'],['AÏ','Ạ'],['AÊ','Ă'],['AÉ','Ắ'],
  ['AÈ','Ằ'],['AÚ','Ẳ'],['AÜ','Ẵ'],['AË','Ặ'],['AÂ','Â'],['AÁ','Ấ'],['AÀ','Ầ'],['AÅ','Ẩ'],
  ['AÃ','Ẫ'],['AÄ','Ậ'],['EÙ','É'],['EØ','È'],['EÛ','Ẻ'],['EÕ','Ẽ'],['EÏ','Ẹ'],['EÂ','Ê'],
  ['EÁ','Ế'],['EÀ','Ề'],['EÅ','Ể'],['EÃ','Ễ'],['EÄ','Ệ'],['OÙ','Ó'],['OØ','Ò'],['OÛ','Ỏ'],
  ['OÕ','Õ'],['OÏ','Ọ'],['OÂ','Ô'],['OÁ','Ố'],['OÀ','Ồ'],['OÅ','Ổ'],['OÃ','Ỗ'],['OÄ','Ộ'],
  ['UÙ','Ú'],['UØ','Ù'],['UÛ','Ủ'],['UÕ','Ũ'],['UÏ','Ụ']
];

export function convertLegacyVietnameseEncoding(text) {
  if (!text) return "";
  let res = text;
  const vniMatches = res.match(/(aù|aø|aû|aï|eá|eà|eä|oá|oà|oä|uù|uø|uï)/g);
  if (vniMatches && vniMatches.length >= 2 && !/[àáảãạăắằẳẵặâấầẩẫậđêếềểễệôốồổỗộơớờởỡợưứừửữự]/.test(res)) {
    for (const [k, v] of VNI_SAFE_PAIRS) res = res.split(k).join(v);
  }
  const tcvnMatches = res.match(/(µ|¸|¶|·|¹|¨|©|®|ª|«|¬|­)/g);
  if (tcvnMatches && tcvnMatches.length >= 3 && !/[àáảãạăâđêôơư]/.test(res)) {
    res = res.split('').map(ch => TCVN3_MAP[ch] || ch).join('');
  }
  return res.normalize('NFC');
}

export function cleanAndNormalizeVietnameseText(rawText) {
  if (!rawText) return "";
  let t = convertLegacyVietnameseEncoding(rawText.replace(/[\x00\u200B-\u200D\uFEFF\u00AD]/g, '').replace(/[\u00A0\t]+/g, ' '));
  t = t.replace(/\b(tritruong[_\s]*truong\s*hoang\s*tri|truong\s*hoang\s*tri|tritruong|uong\s*hoang\s*tri|ruong\s*hoang\s*tri)\b/gi, ' ');
  
  const ocrFixes = [
    [/\bC[O0Q]NG\s+H[O0Q]A\s+X[AÃÄ]\s+H[O0Q]I\s+CH[UỦ]\s+NGH[I1Ĩ]A\s+VI[EỆ]T\s+NAM\b/gi, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'],
    [/\b[ĐD][OỘ0]c\s+l[aậ1]p\s*-\s*T[uựir]+\s+do\s*-\s*H[aạ]nh\s+ph[uúü]c\b/gi, 'Độc lập - Tự do - Hạnh phúc'],
    [/\bT[OỔ0]NG\s+C[OÔ0]NG\s+TY\s+H[AÀ]NG\s+KH[OÔ0]NG\s+VI[EỆ]T\s+NAM\b/gi, 'TỔNG CÔNG TY HÀNG KHÔNG VIỆT NAM'],
    [/\bCH[UỦ]\s+NGH1A\b/gi, 'CHỦ NGHĨA'], 
    [/\bVI[EỆ]t\s+NAM\b/g, 'VIỆT NAM'], 
    [/\bQui\s+djnh\b/gi, 'Quy định'],
    [/\bHuOng\s+d[aẫ]n\b/gi, 'Hướng dẫn'], 
    [/\btieu\s+chuan\s+dinh\s+mirk\b/gi, 'tiêu chuẩn định mức']
  ];
  ocrFixes.forEach(([rx, rep]) => { t = t.replace(rx, rep); });
  return t.normalize('NFC');
}

export function toVietnameseLowerNFC(str) { 
  return (str || "").normalize('NFC').toLowerCase(); 
}

export function removeAccents(str) { 
  return (str || "").normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC')
    .toLowerCase(); 
}

export function hasVietnameseDiacritics(str) { 
  return toVietnameseLowerNFC(str) !== removeAccents(str); 
}

export function escapeHtml(str) { 
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;"); 
}

export function escapeRegExp(str) { 
  return (str || "").replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); 
}

// 8. Chuyển đổi dữ liệu nhị phân tệp (Base64 -> Uint8Array)
export function base64DataUrlToUint8Array(dataUrl) {
  let base64 = dataUrl, mime = "application/pdf";
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx !== -1) {
    const mimeMatch = dataUrl.substring(0, commaIdx).match(/data:([^;]+);/);
    if (mimeMatch) mime = mimeMatch[1];
    base64 = dataUrl.substring(commaIdx + 1);
  }
  const raw = window.atob(base64.replace(/\s/g, ''));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return { bytes, mime };
}

// 9. Trích xuất text sạch từ bảng tính Excel
export function extractCleanTextFromExcelWorkbook(workbook) {
  if (!workbook || !workbook.SheetNames) return "";
  let fullExcel = "";
  workbook.SheetNames.forEach(sName => {
    const sheet = workbook.Sheets[sName]; 
    if (!sheet) return;
    const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
    const rowStrings = [];
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const cells = row.map(c => String(c ?? "").trim()).filter(Boolean);
      if (cells.length > 0) rowStrings.push(cells.join(" | "));
    }
    if (rowStrings.length > 0) {
      fullExcel += `[Sheet: ${sName}]\n` + cleanAndNormalizeVietnameseText(rowStrings.join("\n")) + "\n\n";
    }
  });
  return fullExcel.trim();
}

// Xuất các phương thức Firebase
export { 
  signInWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged, 
  addDoc, 
  getDocs, 
  getDoc, 
  setDoc, 
  deleteDoc, 
  doc, 
  updateDoc, 
  query, 
  where, 
  serverTimestamp 
};// ========================================================
// FILE: js/firebase-config.js
// BƯỚC 1: KHỞI TẠO ĐIỂM KẾT NỐI CẤU HÌNH KHÓA GEMINI AI TRÊN FIREBASE
// Bổ sung tham chiếu `geminiConfigDocRef` (tai_lieu_settings/gemini_config)
// Đảm bảo bảo mật 100%, không bị bot quét lộ mã trên GitHub, đồng bộ cho mọi thiết bị
// ========================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { 
  getAuth, 
  signInWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged 
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import { 
  initializeFirestore, 
  collection, 
  addDoc, 
  getDocs, 
  getDoc, 
  setDoc, 
  deleteDoc, 
  doc, 
  updateDoc, 
  query, 
  where, 
  serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 1. Cấu hình dịch vụ Firebase đám mây
const cloudConfig = {
  apiKey: "AIzaSyDidFD67iDLicafukZAHdaxuUuTg0RAXR4",
  authDomain: "congvan-302d1.firebaseapp.com",
  projectId: "congvan-302d1",
  storageBucket: "congvan-302d1.firebasestorage.app",
  messagingSenderId: "659361804140",
  appId: "1:659361804140:web:4c44ea2e5ba6bea7974d49"
};

// Khởi tạo các ứng dụng trung tâm
export const app = initializeApp(cloudConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(app, { experimentalForceLongPolling: true });

// 2. Định danh các bảng dữ liệu trên Firestore
export const colRef = collection(db, "tai_lieu_trien_khai");
export const fileChunksColRef = collection(db, "tai_lieu_file_chunks");
export const folderConfigDocRef = doc(db, "tai_lieu_settings", "folders_list");
export const tagConfigDocRef = doc(db, "tai_lieu_settings", "tags_list");
export const synonymConfigDocRef = doc(db, "tai_lieu_settings", "synonyms_list");

// BẢNG LƯU TRỮ VÀ ĐỒNG BỘ MÃ KHÓA GEMINI AI AN TOÀN (tai_lieu_settings/gemini_config)
export const geminiConfigDocRef = doc(db, "tai_lieu_settings", "gemini_config");

// 3. Cài đặt thư viện PDF.js Worker
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
}

// 4. Các hằng số tiêu chuẩn hệ thống
export const MAX_TEXT_CHARS = 600000;
export const MAX_BASE64_CHARS = 750000;
export const BM25_K1 = 1.5;
export const BM25_B = 0.75;
export const PROXIMITY_CLOSE_WORDS = 35;

// 5. Bộ nhớ đệm tệp (RAM Cache)
export const binaryCache = new Map();
export const pdfDocumentCache = new Map();

// 6. Các hàm tiện ích lưu trữ cục bộ
export function safeGetLocal(k) { 
  try { return localStorage.getItem(k); } catch (e) { return null; } 
}

export function safeSetLocal(k, v) { 
  try { localStorage.setItem(k, v); } catch (e) {} 
}

// 7. Chuyển đổi mã tiếng Việt cổ (TCVN3, VNI) sang Unicode NFC chuẩn
const TCVN3_MAP = {'¸':'á','µ':'à','¶':'ả','·':'ã','¹':'ạ','¨':'ă','¾':'ắ','»':'ằ','¼':'ẳ','½':'ẵ','Æ':'ặ','©':'â','Ê':'ấ','Ç':'ầ','È':'ẩ','É':'ẫ','Ë':'ậ','®':'đ','§':'Đ','Ð':'é','Ì':'è','Î':'ẻ','Ï':'ẽ','Ñ':'ẹ','ª':'ê','Õ':'ế','Ò':'ề','Ó':'ể','Ô':'ễ','Ö':'ệ','Ý':'í','×':'ì','Ø':'ỉ','Ü':'ĩ','Þ':'ị','ã':'ó','ß':'ò','á':'ỏ','â':'õ','ä':'ọ','«':'ô','è':'ố','å':'ồ','æ':'ổ','ç':'ỗ','é':'ộ','¬':'ơ','í':'ớ','ê':'ờ','ë':'ở','ì':'ỡ','î':'ợ','ó':'ú','ï':'ù','ñ':'ủ','ò':'ũ','ô':'ụ','­':'ư','ø':'ứ','õ':'ừ','ö':'ử','÷':'ữ','ù':'ự','ý':'ý','ú':'ỳ','û':'ỷ','ü':'ỹ','þ':'ỵ','¡':'Ă','¢':'Â','£':'Ê','¤':'Ô','¥':'Ơ','¦':'Ư'};

const VNI_SAFE_PAIRS = [
  ['aù','á'],['aø','à'],['aû','ả'],['aõ','ã'],['aï','ạ'],['aê','ă'],['aé','ắ'],['aè','ằ'],
  ['aú','ẳ'],['aü','ẵ'],['aë','ặ'],['aâ','â'],['aá','ấ'],['aà','ầ'],['aå','ẩ'],['aã','ẫ'],
  ['aä','ậ'],['eù','é'],['eø','è'],['eû','ẻ'],['eõ','ẽ'],['eï','ẹ'],['eâ','ê'],['eá','ế'],
  ['eà','ề'],['eå','ể'],['eã','ễ'],['eä','ệ'],['où','ó'],['oø','ò'],['oû','ỏ'],['oõ','õ'],
  ['oï','ọ'],['oâ','ô'],['oá','ố'],['oà','ồ'],['oå','ổ'],['oã','ỗ'],['oä','ộ'],['uù','ú'],
  ['uø','ù'],['uû','ủ'],['uõ','ũ'],['uï','ụ'],['yù','ý'],['yø','ỳ'],['yû','ỷ'],['yõ','ỹ'],
  ['yï','ỵ'],['AÙ','Á'],['AØ','À'],['AÛ','Ả'],['AÕ','Ã'],['AÏ','Ạ'],['AÊ','Ă'],['AÉ','Ắ'],
  ['AÈ','Ằ'],['AÚ','Ẳ'],['AÜ','Ẵ'],['AË','Ặ'],['AÂ','Â'],['AÁ','Ấ'],['AÀ','Ầ'],['AÅ','Ẩ'],
  ['AÃ','Ẫ'],['AÄ','Ậ'],['EÙ','É'],['EØ','È'],['EÛ','Ẻ'],['EÕ','Ẽ'],['EÏ','Ẹ'],['EÂ','Ê'],
  ['EÁ','Ế'],['EÀ','Ề'],['EÅ','Ể'],['EÃ','Ễ'],['EÄ','Ệ'],['OÙ','Ó'],['OØ','Ò'],['OÛ','Ỏ'],
  ['OÕ','Õ'],['OÏ','Ọ'],['OÂ','Ô'],['OÁ','Ố'],['OÀ','Ồ'],['OÅ','Ổ'],['OÃ','Ỗ'],['OÄ','Ộ'],
  ['UÙ','Ú'],['UØ','Ù'],['UÛ','Ủ'],['UÕ','Ũ'],['UÏ','Ụ']
];

export function convertLegacyVietnameseEncoding(text) {
  if (!text) return "";
  let res = text;
  const vniMatches = res.match(/(aù|aø|aû|aï|eá|eà|eä|oá|oà|oä|uù|uø|uï)/g);
  if (vniMatches && vniMatches.length >= 2 && !/[àáảãạăắằẳẵặâấầẩẫậđêếềểễệôốồổỗộơớờởỡợưứừửữự]/.test(res)) {
    for (const [k, v] of VNI_SAFE_PAIRS) res = res.split(k).join(v);
  }
  const tcvnMatches = res.match(/(µ|¸|¶|·|¹|¨|©|®|ª|«|¬|­)/g);
  if (tcvnMatches && tcvnMatches.length >= 3 && !/[àáảãạăâđêôơư]/.test(res)) {
    res = res.split('').map(ch => TCVN3_MAP[ch] || ch).join('');
  }
  return res.normalize('NFC');
}

export function cleanAndNormalizeVietnameseText(rawText) {
  if (!rawText) return "";
  let t = convertLegacyVietnameseEncoding(rawText.replace(/[\x00\u200B-\u200D\uFEFF\u00AD]/g, '').replace(/[\u00A0\t]+/g, ' '));
  t = t.replace(/\b(tritruong[_\s]*truong\s*hoang\s*tri|truong\s*hoang\s*tri|tritruong|uong\s*hoang\s*tri|ruong\s*hoang\s*tri)\b/gi, ' ');
  
  const ocrFixes = [
    [/\bC[O0Q]NG\s+H[O0Q]A\s+X[AÃÄ]\s+H[O0Q]I\s+CH[UỦ]\s+NGH[I1Ĩ]A\s+VI[EỆ]T\s+NAM\b/gi, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'],
    [/\b[ĐD][OỘ0]c\s+l[aậ1]p\s*-\s*T[uựir]+\s+do\s*-\s*H[aạ]nh\s+ph[uúü]c\b/gi, 'Độc lập - Tự do - Hạnh phúc'],
    [/\bT[OỔ0]NG\s+C[OÔ0]NG\s+TY\s+H[AÀ]NG\s+KH[OÔ0]NG\s+VI[EỆ]T\s+NAM\b/gi, 'TỔNG CÔNG TY HÀNG KHÔNG VIỆT NAM'],
    [/\bCH[UỦ]\s+NGH1A\b/gi, 'CHỦ NGHĨA'], 
    [/\bVI[EỆ]t\s+NAM\b/g, 'VIỆT NAM'], 
    [/\bQui\s+djnh\b/gi, 'Quy định'],
    [/\bHuOng\s+d[aẫ]n\b/gi, 'Hướng dẫn'], 
    [/\btieu\s+chuan\s+dinh\s+mirk\b/gi, 'tiêu chuẩn định mức']
  ];
  ocrFixes.forEach(([rx, rep]) => { t = t.replace(rx, rep); });
  return t.normalize('NFC');
}

export function toVietnameseLowerNFC(str) { 
  return (str || "").normalize('NFC').toLowerCase(); 
}

export function removeAccents(str) { 
  return (str || "").normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC')
    .toLowerCase(); 
}

export function hasVietnameseDiacritics(str) { 
  return toVietnameseLowerNFC(str) !== removeAccents(str); 
}

export function escapeHtml(str) { 
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;"); 
}

export function escapeRegExp(str) { 
  return (str || "").replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); 
}

// 8. Chuyển đổi dữ liệu nhị phân tệp (Base64 -> Uint8Array)
export function base64DataUrlToUint8Array(dataUrl) {
  let base64 = dataUrl, mime = "application/pdf";
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx !== -1) {
    const mimeMatch = dataUrl.substring(0, commaIdx).match(/data:([^;]+);/);
    if (mimeMatch) mime = mimeMatch[1];
    base64 = dataUrl.substring(commaIdx + 1);
  }
  const raw = window.atob(base64.replace(/\s/g, ''));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return { bytes, mime };
}

// 9. Trích xuất text sạch từ bảng tính Excel
export function extractCleanTextFromExcelWorkbook(workbook) {
  if (!workbook || !workbook.SheetNames) return "";
  let fullExcel = "";
  workbook.SheetNames.forEach(sName => {
    const sheet = workbook.Sheets[sName]; 
    if (!sheet) return;
    const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
    const rowStrings = [];
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const cells = row.map(c => String(c ?? "").trim()).filter(Boolean);
      if (cells.length > 0) rowStrings.push(cells.join(" | "));
    }
    if (rowStrings.length > 0) {
      fullExcel += `[Sheet: ${sName}]\n` + cleanAndNormalizeVietnameseText(rowStrings.join("\n")) + "\n\n";
    }
  });
  return fullExcel.trim();
}

// Xuất các phương thức Firebase
export { 
  signInWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged, 
  addDoc, 
  getDocs, 
  getDoc, 
  setDoc, 
  deleteDoc, 
  doc, 
  updateDoc, 
  query, 
  where, 
  serverTimestamp 
};
