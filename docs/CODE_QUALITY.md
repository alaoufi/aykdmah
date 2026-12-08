# تقرير جودة الكود
المشروع: `aykdmah` — 2026-12-08 — 779 ملف مصدر.

## الخلاصة
| الفحص | النتيجة |
|---|---|
| ESLint | 0 أخطاء، 645 تحذيرًا |
| الكود المكرر (jscpd) | 0.32% في 15 موضعًا |
| ملفات وتبعيات غير مستعملة (knip) | 0 ملفًا، 5 تبعية، 801 تصديرًا |
| ثغرات التبعيات (الإنتاج) | .: حرجة 0، عالية 0، متوسطة 0؛ server: حرجة 0، عالية 0، متوسطة 0؛ client: حرجة 0، عالية 0، متوسطة 0 |
| ملفات أطول من 700 سطر | 9 |

## أكثر القواعد مخالفة (ESLint)
| القاعدة | العدد |
|---|---|
| `id-length` | 249 |
| `complexity` | 149 |
| `no-nested-ternary` | 97 |
| `no-unused-vars` | 54 |
| `react-hooks/exhaustive-deps` | 51 |
| `no-restricted-syntax` | 20 |
| `prefer-const` | 11 |
| `max-lines` | 3 |
| `max-depth` | 3 |
| `max-params` | 3 |
| `max-lines-per-function` | 2 |
| `no-useless-escape` | 2 |

## أكثر الملفات حاجة للتنظيف
- `client/src/pages/admin/AdminAdsPage.jsx` (20)
- `server/controllers/adminController.js` (17)
- `client/src/components/layout/Header.jsx` (14)
- `server/models/Request.js` (14)
- `client/src/pages/admin/AdminMenuLayoutPage.jsx` (12)
- `client/src/pages/admin/AdminUsersPage.jsx` (12)
- `client/src/pages/admin/AdminLocationsPage.jsx` (11)
- `server/tests/provider-matching.test.js` (11)
- `server/controllers/providerMapController.js` (10)
- `client/src/components/chat/MessageBubble.jsx` (9)

## الملفات الطويلة
- `server/tests/auth-location.integration.js`: 2039 سطرًا
- `client/src/pages/admin/AdminAdsPage.jsx`: 1344 سطرًا
- `simulator/engine.js`: 1079 سطرًا
- `client/src/pages/ChatPage.jsx`: 988 سطرًا
- `server/controllers/adminController.js`: 947 سطرًا
- `server/tests/security-verification-policy.integration.js`: 845 سطرًا
- `client/src/pages/admin/AdminLocationsPage.jsx`: 757 سطرًا
- `client/src/pages/PromotePage.jsx`: 741 سطرًا
- `client/src/context/CallContext.jsx`: 702 سطرًا

## أكبر التكرارات
- client/src/pages/admin/AdminDisputesPage.jsx:196 ↔ client/src/pages/admin/AdminVerificationsPage.jsx:74 (21 سطرًا)
- client/src/components/admin/ServiceEditorModal.jsx:142 ↔ client/src/pages/admin/AdminCategoriesPage.jsx:328 (20 سطرًا)
- client/src/pages/admin/AdminLocationsPage.jsx:402 ↔ client/src/pages/admin/AdminLocationsPage.jsx:543 (17 سطرًا)
- server/models/Category.js:76 ↔ server/models/Service.js:84 (17 سطرًا)
- client/src/pages/admin/AdminRequestsPage.jsx:275 ↔ client/src/pages/admin/AdminReviewsPage.jsx:151 (16 سطرًا)
- server/models/Category.js:1 ↔ server/models/Service.js:1 (15 سطرًا)
- server/routes/cityRoutes.js:3 ↔ server/routes/regionRoutes.js:3 (14 سطرًا)
- client/src/components/admin/ServiceEditorModal.jsx:165 ↔ client/src/pages/admin/AdminCategoriesPage.jsx:351 (13 سطرًا)

## تبعيات للمراجعة
- devDependencies: @playwright/test
- unlisted: playwright
- unlisted: esbuild
- unlisted: socket.io-client
- unresolved: ./services/integrations/index.js

> التقرير للمعلومات فقط: لا يوقف نشرًا ولا يعدّل ملفًا. لا يُحذف شيء ولا يُصلَح على نطاق واسع إلا بخطة واختبارات.
