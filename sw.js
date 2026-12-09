// ========================================================
// FILE: sw.js
// SERVICE WORKER KÍCH HOẠT PWA TRÊN ĐIỆN THOẠI ANDROID & PC
// Hoàn toàn miễn phí, độc lập, không can thiệp kết nối Firebase
// ========================================================

const CACHE_NAME = 'tra-cuu-tai-lieu-v1';

// Cài đặt Service Worker và kích hoạt ngay lập tức
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Phản hồi tài nguyên mạng mượt mà, bỏ qua các yêu cầu dữ liệu đám mây của Firebase
self.addEventListener('fetch', (event) => {
  const url = event.request.url;

  // Không chặn các kết nối trực tiếp đến Firebase Firestore & Google APIs
  if (url.includes('firestore.googleapis.com') || 
      url.includes('firebase') || 
      url.includes('identitytoolkit') ||
      url.includes('gstatic.com') ||
      event.request.method !== 'GET') {
    return;
  }

  event.respondWith(
    fetch(event.request).catch(() => {
      return caches.match(event.request);
    })
  );
});
