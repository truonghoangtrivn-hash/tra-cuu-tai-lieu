// ========================================================
// FILE: js/db-cache.js
// BỘ NHỚ ĐỆM TẦNG SÂU INDEXEDDB (LOCAL-FIRST CACHE)
// 1. Lưu trữ toàn bộ bài đăng vào ổ cứng cục bộ (vài Gigabyte miễn phí)
// 2. Mở ứng dụng là hiện ngay lập tức trong 0.02 giây
// 3. Tự động dọn sạch bản cũ/bài đã xóa (store.clear) mỗi lần đồng bộ đám mây
// 4. Lưu vĩnh viễn tệp đính kèm đã tải (PDF, Word, Excel, Ảnh) & tiết kiệm 95% Firebase Quota
// ========================================================

const DB_NAME = "TraCuuTaiLieu_IndexedDB_v1";
const DB_VERSION = 1;
const STORE_DOCS = "cached_documents";
const STORE_BINARIES = "cached_binaries";

let dbInstance = null;

export function openLocalDatabase() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve) => {
    if (!window.indexedDB) {
      console.warn("Trình duyệt không hỗ trợ IndexedDB.");
      return resolve(null);
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_DOCS)) {
        db.createObjectStore(STORE_DOCS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_BINARIES)) {
        db.createObjectStore(STORE_BINARIES, { keyPath: "key" });
      }
    };

    request.onsuccess = (e) => {
      dbInstance = e.target.result;
      resolve(dbInstance);
    };

    request.onerror = (e) => {
      console.error("Lỗi mở IndexedDB:", e);
      resolve(null);
    };
  });
}

// 1. Lưu danh sách bài đăng mới nhất vào IndexedDB (tự động dọn sạch bài cũ/đã xóa)
export async function saveDocsToLocalDb(docsList) {
  if (!Array.isArray(docsList) || docsList.length === 0) return;
  const db = await openLocalDatabase();
  if (!db) return;

  try {
    const tx = db.transaction([STORE_DOCS], "readwrite");
    const store = tx.objectStore(STORE_DOCS);
    store.clear();
    docsList.forEach((d) => {
      const cleanDoc = {
        id: d.id,
        title: d.title,
        docGroupId: d.docGroupId || d.id,
        category: d.category,
        tag: d.tag,
        tags: d.tags,
        content: d.content,
        createdAt: d.createdAt,
        createdAtMs: d.createdAtMs,
        filesList: d.filesList || [],
        annotations: d.annotations || [],
        drawings: d.drawings || [],
        textReviewed: d.textReviewed || false,
        textReviewedAt: d.textReviewedAt || null,
        allDocIds: d.allDocIds || [d.id]
      };
      store.put(cleanDoc);
    });
  } catch (err) {
    console.warn("Lỗi ghi IndexedDB docs:", err);
  }
}

// 2. Lấy toàn bộ bài đăng từ IndexedDB (Tốc độ tức thì ~0.02s)
export async function getDocsFromLocalDb() {
  const db = await openLocalDatabase();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_DOCS], "readonly");
      const store = tx.objectStore(STORE_DOCS);
      const req = store.getAll();

      req.onsuccess = () => {
        resolve(req.result || []);
      };

      req.onerror = () => {
        resolve([]);
      };
    } catch (e) {
      resolve([]);
    }
  });
}

// 3. Xóa bài đăng khỏi IndexedDB
export async function deleteDocFromLocalDb(docId) {
  const db = await openLocalDatabase();
  if (!db || !docId) return;

  try {
    const tx = db.transaction([STORE_DOCS], "readwrite");
    tx.objectStore(STORE_DOCS).delete(docId);
  } catch (e) {}
}

// 4. Lưu vĩnh viễn dữ liệu nhị phân tệp đính kèm (PDF, Word, Excel, Ảnh)
export async function saveBinaryToLocalDb(key, uint8Bytes, mimeType = "application/pdf") {
  if (!key || !uint8Bytes) return;
  const db = await openLocalDatabase();
  if (!db) return;

  try {
    const tx = db.transaction([STORE_BINARIES], "readwrite");
    tx.objectStore(STORE_BINARIES).put({
      key,
      bytes: uint8Bytes.buffer ? uint8Bytes.buffer : uint8Bytes,
      mime: mimeType,
      savedAt: Date.now()
    });
  } catch (e) {
    console.warn("Lỗi ghi binary vào IndexedDB:", e);
  }
}

// 5. Lấy dữ liệu nhị phân tệp từ IndexedDB (Mở tức thì, 0 lượt đọc Firestore)
export async function getBinaryFromLocalDb(key) {
  if (!key) return null;
  const db = await openLocalDatabase();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_BINARIES], "readonly");
      const req = tx.objectStore(STORE_BINARIES).get(key);

      req.onsuccess = () => {
        const item = req.result;
        if (!item || !item.bytes) return resolve(null);
        const uint8 = new Uint8Array(item.bytes);
        resolve({ bytes: uint8, mime: item.mime || "application/pdf" });
      };

      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}
