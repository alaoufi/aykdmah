import axios from 'axios';
import i18n, { SUPPORTED_LANG_CODES } from '../i18n';

const baseURL = import.meta.env.VITE_API_URL || '';

const api = axios.create({
  baseURL: `${baseURL}/api`,
  withCredentials: false,
  timeout: 30000,
});

export const TOKEN_KEY = 'lsm_token';
// The admin area keeps its own session, apart from the site's (AYK-114): signing in at /admin
// never signs the site in, and the site never shows the admin account.
export const ADMIN_TOKEN_KEY = 'lsm_admin_token';
export const isAdminScope = () => typeof window !== 'undefined' && /^\/admin(\/|$)/.test(window.location.pathname);
export const tokenKey = () => (isAdminScope() ? ADMIN_TOKEN_KEY : TOKEN_KEY);
export const TOKEN_CHANGE_EVENT = 'ayk:session-change';
const memoryTokens = {};
let memoryOnly = false;

export function getToken() {
  if (memoryOnly) return memoryTokens[tokenKey()] || null;
  try { return localStorage.getItem(tokenKey()); } catch (_) { memoryOnly = true; return memoryTokens[tokenKey()] || null; }
}
export function setToken(token) {
  const previous = getToken();
  const key = tokenKey();
  const memoryToken = typeof token === 'string' && token ? token : null;
  memoryTokens[key] = memoryToken;
  try {
    if (memoryToken) localStorage.setItem(key, memoryToken);
    else localStorage.removeItem(key);
    localStorage.removeItem('lsm_auth_session');
  } catch (_) { memoryOnly = true; /* Keep the current session usable when storage is unavailable. */ }
  if (globalThis.caches) void caches.delete('api-cache').catch(() => {});
  if (previous !== memoryToken && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(TOKEN_CHANGE_EVENT));
  }
}

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  // The server keeps the admin area's cookie apart from the site's (AYK-151).
  if (isAdminScope()) config.headers.set('X-Ayk-Scope', 'admin');
  // Resolve this at dispatch time so changing language also changes API
  // validation and account messages without a reload.
  if (!config.headers.has('Accept-Language')) {
    const language = String(i18n.resolvedLanguage || i18n.language || 'en').toLowerCase().split(/[-_]/)[0];
    config.headers.set('Accept-Language', SUPPORTED_LANG_CODES.includes(language) ? language : 'en');
  }
  return config;
}, undefined, { synchronous: true });

// AYK-376 (the owner: «أي حفظ لا بد من رسالة جميلة: تم الحفظ، تم، أو ذكر أسباب الرفض»). Every save
// (a change sent with PUT/PATCH/DELETE, and the administration's additions) shows «✅ تم الحفظ» with
// «تم»; a refused save shows its reasons, numbered. Background traffic (reading marks, presence,
// chat, calls, sign-in…) stays quiet, and a request can opt out with { quiet: true }.
const QUIET = /\/(read|favorite|visits|push|presence|typing|translations?|nudge|location|language|heartbeat|devices|seen)(\/|\?|$)|^\/(auth|chat|notifications|calls|media|tracking)\b/;
const isSave = cfg => {
  if (!cfg || cfg.quiet) return false;
  const method = String(cfg.method || 'get').toLowerCase();
  const url = String(cfg.url || '');
  if (QUIET.test(url)) return false;
  return ['put', 'patch', 'delete'].includes(method) || (method === 'post' && isAdminScope());
};
// AYK-573 (the owner: «تأكد انه حفظ بنجاح، ورسالة تأكيد تم حفظ .... بنجاح»): a save may name what it saved
// ({ saved: 'location' } → «تم حفظ الموقع بنجاح»), and may check the server's answer really holds what was sent
// ({ verify: res => boolean }); an answer that does not is shown as «لم يُحفظ», never as saved.
const savedText = cfg => (cfg.savedKey ? i18n.t(cfg.savedKey) : String(cfg.method).toLowerCase() === 'delete' ? i18n.t('dialog.deleted')
  : cfg.saved ? i18n.t('profile.saved_what', { what: i18n.t(`saved_what.${cfg.saved}`) }) : i18n.t('profile.saved_toast'));
const announceSaved = cfg => {
  import('../components/common/Flash').then(({ flash }) => flash(`✅ ${savedText(cfg)}`)).catch(() => {});
};
export class NotSavedError extends Error {
  constructor() { super(i18n.t('profile.not_saved_check')); this.name = 'NotSavedError'; }
}
const announceNotSaved = () => {
  import('../components/common/AppDialog').then(({ showAlert }) => showAlert({
    title: i18n.t('profile.not_saved'), tone: 'danger', confirmText: i18n.t('dialog.done'), message: i18n.t('profile.not_saved_check'),
  })).catch(() => {});
};
const announceRefused = err => {
  const body = err.response?.data || {};
  const list = (Array.isArray(body.errors) ? body.errors : body.errors?.message ? [body.errors] : [])
    .map(item => (typeof item === 'string' ? item : item?.message)).filter(Boolean);
  // The administration is Arabic only and its servers messages are already the reason in Arabic (AYK-540: «مفتاح الواجهة (API) مطلوب»):
  // show it, not the generic line of the status code.
  const own = isAdminScope() && typeof body.message === 'string' && /[\u0600-\u06ff]/.test(body.message) ? body.message : null;
  const reasons = own ? [own] : [...new Set(list.length ? list : [apiError(err)])].filter(Boolean);
  import('../components/common/AppDialog').then(({ showAlert }) => showAlert({
    title: i18n.t('profile.not_saved'), tone: 'danger', confirmText: i18n.t('dialog.done'),
    message: reasons.length > 1 ? reasons.map((r, i) => `${i + 1}. ${r}`).join('\n') : reasons[0] || '',
  })).catch(() => {});
};

// AYK-573: every change the server accepted moves this mark, so a reading of the account made before it
// (shared for 2 seconds, AuthContext) is not used again after a save.
let changeMark = 0;
export const lastChange = () => changeMark;

api.interceptors.response.use(
  (res) => {
    if (String(res.config?.method || 'get').toLowerCase() !== 'get') changeMark += 1;
    if (typeof res.config?.verify === 'function' && !res.config.verify(res)) {
      if (!res.config.quiet) announceNotSaved();
      return Promise.reject(new NotSavedError());
    }
    if (isSave(res.config) || ((res.config?.saved || res.config?.savedKey) && !res.config.quiet)) announceSaved(res.config);
    return res;
  },
  (err) => {
    if (isSave(err.config) && [400, 403, 409, 422].includes(err.response?.status)) announceRefused(err);
    // AYK-272: the server's waiting room was full ("busy_queue", 503 with Retry-After). A read is
    // asked again by itself after the given pause (with a little spread, so a crowd does not come
    // back all at once), up to three times; only then is the person told it is busy.
    const cfg = err.config;
    if (err.response?.status === 503 && err.response.data?.code === 'busy_queue' && cfg
        && String(cfg.method || 'get').toLowerCase() === 'get' && (cfg.__busyRetries || 0) < 3) {
      cfg.__busyRetries = (cfg.__busyRetries || 0) + 1;
      const pause = (Number(err.response.data.retry_after) || 2) * 1000 * cfg.__busyRetries + Math.floor(Math.random() * 1500);
      return new Promise(resolve => setTimeout(resolve, pause)).then(() => api(cfg));
    }
    if (err.response && err.response.status === 401) {
      const url = String(err.config?.url || '');
      const credentialCheck = /^\/auth\/(login|password)(?:\?|$)/.test(url);
      const authorization = err.config?.headers?.get?.('Authorization')
        || err.config?.headers?.Authorization;
      const requestToken = typeof authorization === 'string'
        ? authorization.replace(/^Bearer\s+/i, '') : null;
      // An expired request from a previous session must not sign out a newer
      // session. Incorrect login/current-password entries are form errors.
      if (!credentialCheck && requestToken && requestToken === getToken()) {
        setToken(null);
        const loginPath = window.location.pathname.startsWith('/admin') ? '/admin/login' : '/login';
        if (window.location.pathname !== loginPath) {
          window.location.href = loginPath;
        }
      }
    }
    return Promise.reject(err);
  }
);

// Known response codes and legacy translated messages resolve to UI keys.
// Unknown server/transport messages can contain diagnostics or private data;
// keep those out of the interface and show a translated explanation instead.
const errorKeys = new Map();
const errorMessages = new Map();
const statusErrorKeys = new Map([
  [400, 'errors.invalid_data'], [401, 'errors.unauthorized'], [403, 'errors.forbidden'],
  [404, 'errors.not_found'], [409, 'errors.conflict'], [422, 'errors.invalid_data'],
  [429, 'errors.too_many_requests'], [503, 'errors.busy'],
]);

for (const [code, key, messages] of [
  ["invalid_data", "errors.invalid_data", ["بيانات غير صحيحة","Invalid data","غلط ڈیٹا","অবৈধ তথ্য","अमान्य डेटा","তথ্য সঠিক নয়","डेटा सही नहीं है","അസാധുവായ ഡാറ്റ","Hindi wasto ang data","Data tidak valid","डाटा गलत छ","ትክክል ያልሆነ መረጃ","Geçersiz veri"]],
  ["type_invalid", "errors.invalid_data", ["النوع غير صحيح","Invalid type","غلط قسم","অবৈধ ধরন","अमान्य प्रकार","ধরন সঠিক নয়","प्रकार सही नहीं है","അസാധുവായ തരം","Hindi wasto ang uri","Jenis tidak valid","प्रकार गलत छ","ልክ ያልሆነ አይነት","Geçersiz tür"]],
  ["user_id_required", "errors.invalid_data", ["user_id مطلوب","user_id is required","user_id درکار ہے","user_id প্রয়োজন","user_id आवश्यक है","user_id ज़रूरी है","user_id ആവശ്യമാണ്","Kailangan ang user_id","user_id diperlukan","user_id आवश्यक छ","user_id ያስፈልጋል","user_id gereklidir"]],
  ["amount_invalid", "errors.invalid_data", ["المبلغ غير صحيح","Invalid amount","غلط رقم","অবৈধ পরিমাণ","अमान्य राशि","رقم درست نہیں","পরিমাণ সঠিক নয়","रकम सही नहीं है","അസാധുവായ തുക","Hindi wasto ang halaga","Jumlah tidak valid","रकम गलत छ","ልክ ያልሆነ መጠን","Geçersiz tutar"]],
  ["file_type_blocked", "errors.invalid_data", ["نوع الملف غير مسموح","File type not allowed","فائل کی قسم کی اجازت نہیں","ফাইলের ধরন অনুমোদিত নয়","फ़ाइल प्रकार अनुमत नहीं","اس قسم کی فائل کی اجازت نہیں","इस प्रकार की फ़ाइल की अनुमति नहीं है","ഫയൽ തരം അനുവദനീയമല്ല","Hindi pinapayagan ang uri ng file","Jenis file tidak diizinkan","यो प्रकारको फाइल अनुमति छैन","የፋይል አይነት አልተፈቀደም","Bu dosya türüne izin verilmiyor"]],
  ["file_ext_blocked", "errors.invalid_data", ["امتداد الملف غير مسموح","File extension not allowed","فائل ایکسٹینشن کی اجازت نہیں","ফাইল এক্সটেনশন অনুমোদিত নয়","फ़ाइल एक्सटेंशन अनुमत नहीं","اس ایکسٹینشن والی فائل کی اجازت نہیں","इस एक्सटेंशन वाली फ़ाइल की अनुमति नहीं है","ഫയൽ എക്സ്റ്റൻഷൻ അനുവദനീയമല്ല","Hindi pinapayagan ang extension ng file","Ekstensi file tidak diizinkan","यो फाइल एक्सटेन्सन अनुमति छैन","የፋይል ቅጥያ አልተፈቀደም","Bu dosya uzantısına izin verilmiyor"]],
  ["message_empty", "errors.invalid_data", ["الرسالة فارغة","Message is empty","پیغام خالی ہے","বার্তা খালি","संदेश खाली है","സന്ദേശം ശൂന്യമാണ്","Walang laman ang mensahe","Pesan kosong","सन्देश खाली छ","መልዕክቱ ባዶ ነው","Mesaj boş"]],
  ["cannot_chat_self", "errors.invalid_data", ["لا يمكن محادثة نفسك","You cannot message yourself","آپ خود کو پیغام نہیں بھیج سکتے","আপনি নিজেকে বার্তা পাঠাতে পারবেন না","आप स्वयं को संदेश नहीं भेज सकते","आप खुद को संदेश नहीं भेज सकते","നിങ്ങൾക്ക് സ്വയം സന്ദേശം അയയ്ക്കാനാവില്ല","Hindi ka puwedeng mag-message sa sarili mo","Anda tidak dapat mengirim pesan ke diri sendiri","तपाईं आफैंलाई सन्देश पठाउन सक्नुहुन्न","ለራስዎ መልዕክት መላክ አይችሉም።","Kendinize mesaj gönderemezsiniz"]],
  ["chat_needs_two", "errors.invalid_data", ["لا يمكن بدء محادثة بدون طرفين","A conversation needs two participants","بات چیت کے لیے دو فریق درکار","একটি কথোপকথনের জন্য দুই অংশগ্রহণকারী প্রয়োজন","बातचीत के लिए दो प्रतिभागी आवश्यक हैं","دو فریقوں کے بغیر گفتگو شروع نہیں ہو سکتی","दो लोगों के बिना चैट शुरू नहीं हो सकती","രണ്ടുപേരില്ലാതെ ചാറ്റ് ആരംഭിക്കാനാവില്ല","Kailangan ng dalawang kalahok para makapagsimula ng usapan","Percakapan tidak dapat dimulai tanpa dua pihak","दुई पक्ष बिना च्याट सुरु गर्न सकिँदैन","ያለ ሁለት ተሳታፊዎች ውይይት መጀመር አይቻልም","İki taraf olmadan sohbet başlatılamaz"]],
  ["server_error", "errors.generic", ["خطأ داخلي في الخادم","Internal server error","سرور میں اندرونی خرابی","অভ্যন্তরীণ সার্ভার ত্রুটি","आंतरिक सर्वर त्रुटि","सर्वर में अंदरूनी खराबी","സെർവറിൽ ആന്തരിക പിശക്","May internal na error sa server","Kesalahan internal server","आन्तरिक सर्भर त्रुटि","የውስጥ አገልጋይ ስህተት","İç sunucu hatası"]],
  ["not_found", "errors.not_found", ["غير موجود","Not found","نہیں ملا","পাওয়া যায়নি","नहीं मिला","കണ്ടെത്തിയില്ല","Hindi natagpuan","Tidak ditemukan","भेटिएन","አልተገኘም","Bulunamadı"]],
  ["route_not_found", "errors.not_found", ["المسار غير موجود","Route not found","راستہ نہیں ملا","রুট পাওয়া যায়নি","मार्ग नहीं मिला","پاتھ نہیں ملا","पाथ नहीं मिला","റൂട്ട് കണ്ടെത്തിയില്ല","Hindi natagpuan ang route","Jalur tidak ditemukan","मार्ग फेला परेन","መንገድ አልተገኘም","Adres bulunamadı"]],
  ["plan_not_found", "errors.not_found", ["الباقة غير موجودة","Plan not found","پلان نہیں ملا","প্ল্যান পাওয়া যায়নি","योजना नहीं मिली","प्लान नहीं मिला","പ്ലാൻ കണ്ടെത്തിയില്ല","Hindi natagpuan ang plano","Paket tidak ditemukan","योजना फेला परेन","ጥቅሉ አልተገኘም","Paket bulunamadı"]],
  ["account_not_found", "errors.not_found", ["الحساب غير موجود","Account not found","اکاؤنٹ نہیں ملا","অ্যাকাউন্ট পাওয়া যায়নি","खाता नहीं मिला","അക്കൗണ്ട് കണ്ടെത്തിയില്ല","Hindi natagpuan ang account","Akun tidak ditemukan","खाता फेला परेन","መለያው አልተገኘም","Hesap bulunamadı"]],
  ["deny_blocked", "errors.blocked", ["لا يمكن التواصل: أحد الطرفين حظر الآخر.","Contact is not possible: one side blocked the other.","رابطہ ممکن نہیں: ایک فریق نے دوسرے کو بلاک کیا ہے۔","যোগাযোগ সম্ভব নয়: এক পক্ষ অন্যকে ব্লক করেছে।","संपर्क संभव नहीं: एक पक्ष ने दूसरे को ब्लॉक किया है।","ബന്ധപ്പെടാനാവില്ല: ഒരു കക്ഷി മറ്റേയാളെ ബ്ലോക്ക് ചെയ്തു.","Hindi puwedeng makipag-ugnayan: may nag-block sa isa.","Tidak bisa berkomunikasi: salah satu pihak memblokir yang lain.","सम्पर्क सम्भव छैन: एक पक्षले अर्कोलाई ब्लक गरेको छ।","መገናኘት አይቻልም፦ አንዱ ወገን ሌላውን አግዷል።","İletişim mümkün değil: taraflardan biri diğerini engelledi."]],
  ["block_during_work", "errors.block_during_work", ["لا يمكن الحظر أثناء العمل المسند بينكما أو خلال أيام المراجعة والضمان.","You cannot block while you work together on a request or during its review and warranty days.","آپ دونوں کے درمیان جاری کام یا جائزے اور وارنٹی کے دنوں میں بلاک نہیں کیا جا سکتا۔","আপনাদের মধ্যে চলমান কাজ বা পর্যালোচনা ও ওয়ারেন্টির দিনে ব্লক করা যাবে না।","आपके बीच चल रहे काम या समीक्षा और वारंटी के दिनों में ब्लॉक नहीं किया जा सकता।","നിങ്ങൾക്കിടയിലെ ജോലി നടക്കുമ്പോഴോ അവലോകന-വാറന്റി ദിവസങ്ങളിലോ ബ്ലോക്ക് ചെയ്യാനാവില്ല.","Hindi puwedeng mag-block habang may trabaho kayo o sa mga araw ng pagsusuri at warranty.","Tidak bisa memblokir selama pekerjaan bersama atau masa peninjauan dan garansi.","तपाईंहरूबीच काम चलिरहँदा वा समीक्षा र वारेन्टीका दिनमा ब्लक गर्न मिल्दैन।","በመካከላችሁ ስራ እያለ ወይም በግምገማ እና ዋስትና ቀናት ማገድ አይቻልም።","Aranızda atanmış bir iş sürerken veya inceleme ve garanti günlerinde engelleme yapılamaz."]],
  ["deny_blocked_by_you", "errors.blocked_by_you", ["أنت حظرت هذا الشخص، فلا مراسلة ولا اتصال بينكما. لإلغاء الحظر افتح المحادثة معه واضغط «✅ إلغاء الحظر».","You blocked this person, so there are no messages or calls between you. To unblock, open your chat with them and tap \"✅ Unblock\".","آپ نے اس شخص کو بلاک کیا ہے۔ بلاک ختم کرنے کے لیے ان سے گفتگو کھولیں اور «✅ بلاک ختم کریں» دبائیں۔","আপনি এই ব্যক্তিকে ব্লক করেছেন। আনব্লক করতে তাঁর সাথে চ্যাট খুলে «✅ আনব্লক» চাপুন।","आपने इस व्यक्ति को ब्लॉक किया है। अनब्लॉक करने के लिए उनसे चैट खोलें और «✅ अनब्लॉक» दबाएँ।","آپ نے اس شخص کو بلاک کیا ہے، اس لیے آپ کے درمیان نہ پیغام ہو سکتا ہے نہ کال۔ بلاک ختم کرنے کے لیے ان سے گفتگو کھولیں اور «✅ بلاک ختم کریں» دبائیں۔","আপনি এই ব্যক্তিকে ব্লক করেছেন, তাই আপনাদের মধ্যে বার্তা বা কল হবে না। আনব্লক করতে তাঁর সাথে চ্যাট খুলে «✅ আনব্লক করুন» চাপুন।","आपने इस व्यक्ति को ब्लॉक किया है, इसलिए आपके बीच न संदेश हो सकते हैं न कॉल। अनब्लॉक करने के लिए उनसे चैट खोलें और «✅ अनब्लॉक करें» दबाएँ।","നിങ്ങൾ ഈ വ്യക്തിയെ ബ്ലോക്ക് ചെയ്തതിനാൽ നിങ്ങൾക്കിടയിൽ സന്ദേശങ്ങളോ കോളുകളോ ഇല്ല. അൺബ്ലോക്ക് ചെയ്യാൻ അവരുമായുള്ള ചാറ്റ് തുറന്ന് «✅ അൺബ്ലോക്ക്» അമർത്തുക.","Na-block mo ang taong ito, kaya walang mensahe o tawag sa pagitan ninyo. Para i-unblock, buksan ang chat ninyo at pindutin ang «✅ I-unblock».","Anda memblokir orang ini, jadi tidak ada pesan atau panggilan di antara Anda berdua. Untuk membuka blokir, buka obrolan dengannya dan ketuk «✅ Buka blokir».","तपाईंले यो व्यक्तिलाई ब्लक गर्नुभएको छ। अनब्लक गर्न च्याट खोलेर «✅ अनब्लक गर्नुहोस्» थिच्नुहोस्।","ይህን ሰው ስላገዱ በመካከላችሁ መልዕክትም ጥሪም የለም። እገዳውን ለማንሳት ከእሱ ጋር ያለውን ውይይት ከፍተው «✅ እገዳውን ያንሱ» ይጫኑ።","Bu kişiyi engellediniz; aranızda mesajlaşma ve arama yapılamaz. Engeli kaldırmak için onunla olan sohbeti açıp \"✅ Engeli kaldır\" düğmesine dokunun."]],
  ["deny_blocked_you", "errors.blocked_you", ["هذا الشخص حظرك، فلا يمكنك مراسلته أو الاتصال به.","This person blocked you, so you cannot message or call them.","اس شخص نے آپ کو بلاک کیا ہے، آپ پیغام یا کال نہیں کر سکتے۔","এই ব্যক্তি আপনাকে ব্লক করেছেন, তাই বার্তা বা কল করা যাবে না।","इस व्यक्ति ने आपको ब्लॉक किया है, आप संदेश या कॉल नहीं कर सकते।","ഈ വ്യക്തി നിങ്ങളെ ബ്ലോക്ക് ചെയ്തു, സന്ദേശമോ കോളോ സാധ്യമല്ല.","Na-block ka ng taong ito, kaya hindi ka makakapag-mensahe o tumawag.","Orang ini memblokir Anda, jadi Anda tidak bisa mengirim pesan atau menelepon.","यो व्यक्तिले तपाईंलाई ब्लक गर्नुभएको छ, सन्देश वा कल गर्न सकिँदैन।","ይህ ሰው አግዶዎታል፤ መልዕክት መላክም ሆነ መደወል አይችሉም።","Bu kişi sizi engelledi; ona mesaj gönderemez ve onu arayamazsınız."]],
  ["account_delete_admin", "errors.account_delete_admin", ["حساب الإدارة لا يُحذف من هنا.","An admin account cannot be deleted here.","انتظامی اکاؤنٹ یہاں سے حذف نہیں ہوتا۔","প্রশাসনিক অ্যাকাউন্ট এখান থেকে মোছা যায় না।","प्रशासन खाता यहाँ से नहीं हटता।","एडमिन खाता यहाँ से नहीं हटाया जा सकता।","അഡ്മിൻ അക്കൗണ്ട് ഇവിടെ നിന്ന് ഇല്ലാതാക്കാനാവില്ല.","Hindi mabubura dito ang admin account.","Akun admin tidak bisa dihapus di sini.","प्रशासन खाता यहाँबाट मेटिँदैन।","የአስተዳደር መለያ ከዚህ አይሰረዝም።","Yönetici hesabı buradan silinemez."]],
  ["account_delete_wrong_password", "errors.account_delete_wrong_password", ["كلمة المرور غير صحيحة.","Wrong password.","غلط پاس ورڈ۔","ভুল পাসওয়ার্ড।","गलत पासवर्ड।","തെറ്റായ പാസ്‌വേഡ്.","Maling password.","Kata sandi salah.","የተሳሳተ የይለፍ ቃል።","Yanlış şifre."]],
  ["account_delete_active_jobs", "errors.account_delete_active_jobs", ["لا يمكن حذف الحساب وعندك أعمال جارية. أنهها أو انسحب منها أولًا.","You have work in progress. Finish it or withdraw first.","جاری کام ہیں۔ پہلے مکمل کریں یا دستبردار ہوں۔","চলমান কাজ আছে। আগে শেষ করুন বা সরে যান।","चल रहा काम है। पहले पूरा करें या हटें।","You cannot delete your account while you have work in progress. Finish it or withdraw from it first.","جاری کام ہوتے ہوئے اکاؤنٹ حذف نہیں ہو سکتا۔ پہلے انہیں مکمل کریں یا ان سے دستبردار ہو جائیں۔","চলমান কাজ থাকা অবস্থায় অ্যাকাউন্ট মোছা যাবে না। আগে কাজ শেষ করুন বা কাজ থেকে সরে যান।","काम चलते रहते खाता नहीं हटाया जा सकता। पहले उन्हें पूरा करें या उनसे हट जाएँ।","നടക്കുന്ന ജോലികൾ ഉള്ളപ്പോൾ അക്കൗണ്ട് ഇല്ലാതാക്കാനാവില്ല. ആദ്യം അവ പൂർത്തിയാക്കുകയോ അവയിൽ നിന്ന് പിന്മാറുകയോ ചെയ്യുക.","Hindi mabubura ang account habang may kasalukuyan kang trabaho. Tapusin ito o umatras muna.","Akun tidak dapat dihapus selama Anda masih memiliki pekerjaan yang berjalan. Selesaikan atau mundur dulu.","काम चलिरहेको बेला खाता मेटाउन सकिँदैन। पहिले काम सक्नुहोस् वा त्यसबाट हट्नुहोस्।","በሂደት ላይ ያሉ ሥራዎች እያሉ መለያውን መሰረዝ አይቻልም። መጀመሪያ ያጠናቅቋቸው ወይም ከእነሱ ይውጡ።","Devam eden işleriniz varken hesabınızı silemezsiniz. Önce bunları tamamlayın veya bunlardan çekilin."]],
  ["forbidden", "errors.forbidden", ["لا تملك صلاحية للوصول","You do not have permission","آپ کو اجازت نہیں","আপনার অনুমতি নেই","आपके पास अनुमति नहीं है","You do not have permission to access this","آپ کو رسائی کی اجازت نہیں","আপনার প্রবেশের অনুমতি নেই","നിങ്ങൾക്ക് ഇതിന് അനുമതിയില്ല","Wala kang pahintulot","Anda tidak memiliki izin akses","तपाईंलाई पहुँचको अनुमति छैन","የመድረስ ፈቃድ የለዎትም","Erişim yetkiniz yok"]],
  ["cannot_block_self", "errors.forbidden", ["لا يمكن حظر نفسك","You cannot block yourself","آپ خود کو بلاک نہیں کر سکتے","আপনি নিজেকে ব্লক করতে পারবেন না","आप स्वयं को ब्लॉक नहीं कर सकते","आप खुद को ब्लॉक नहीं कर सकते","നിങ്ങൾക്ക് സ്വയം ബ്ലോക്ക് ചെയ്യാനാവില്ല","Hindi mo puwedeng i-block ang sarili mo","Anda tidak dapat memblokir diri sendiri","तपाईं आफैंलाई ब्लक गर्न सक्नुहुन्न","ራስዎን ማገድ አይችሉም።","Kendinizi engelleyemezsiniz"]],
  ["cannot_delete_self", "errors.forbidden", ["لا يمكن حذف نفسك","You cannot delete yourself","آپ خود کو حذف نہیں کر سکتے","আপনি নিজেকে মুছতে পারবেন না","आप स्वयं को हटा नहीं सकते","आप खुद को हटा नहीं सकते","നിങ്ങൾക്ക് സ്വയം ഇല്ലാതാക്കാനാവില്ല","Hindi mo puwedeng burahin ang sarili mo","Anda tidak dapat menghapus diri sendiri","तपाईं आफैंलाई मेटाउन सक्नुहुन्न","ራስዎን መሰረዝ አይችሉም።","Kendinizi silemezsiniz"]],
  ["badges_disabled", "errors.forbidden", ["خدمة الشارات معطّلة حالياً","Badges are currently disabled","بیجز فی الحال غیر فعال ہیں","ব্যাজ এখন নিষ্ক্রিয়","बैज वर्तमान में अक्षम हैं","बैज सेवा अभी बंद है","നിലവിൽ ബാഡ്ജുകൾ പ്രവർത്തനരഹിതമാണ്","Naka-disable ang serbisyo ng badge sa ngayon","Layanan lencana sedang dinonaktifkan","ब्याज सेवा हाल बन्द छ","የባጅ አገልግሎት በአሁኑ ጊዜ ተሰናክሏል","Rozet hizmeti şu anda devre dışı"]],
  ["ads_user_requests_disabled", "errors.forbidden", ["طلبات الإعلانات معطّلة حالياً","User ad requests are disabled","صارف اشتہار درخواستیں غیر فعال ہیں","ব্যবহারকারী বিজ্ঞাপন অনুরোধ নিষ্ক্রিয়","उपयोगकर्ता विज्ञापन अनुरोध अक्षम हैं","Ad requests are currently disabled","اشتہار کی درخواستیں فی الحال بند ہیں","বিজ্ঞাপনের অনুরোধ এখন বন্ধ আছে","विज्ञापन के अनुरोध अभी बंद हैं","പരസ്യ അഭ്യർത്ഥനകൾ നിലവിൽ പ്രവർത്തനരഹിതമാണ്","Naka-disable ang mga kahilingan para sa ad sa ngayon","Permintaan iklan sedang dinonaktifkan","विज्ञापन अनुरोधहरू हाल बन्द छन्","የማስታወቂያ ጥያቄዎች በአሁኑ ጊዜ ተሰናክለዋል","Reklam talepleri şu anda devre dışı"]],
  ["must_login", "errors.unauthorized", ["يجب تسجيل الدخول","You must sign in","آپ کو لاگ ان کرنا ہوگا","আপনাকে সাইন ইন করতে হবে","आपको साइन इन करना होगा","आपको लॉग इन करना होगा","സൈൻ ഇൻ ചെയ്യേണ്ടതുണ്ട്","Kailangan mong mag-sign in","Anda harus masuk terlebih dahulu","तपाईंले साइन इन गर्नुपर्छ","መግባት አለብዎት","Giriş yapmanız gerekiyor"]],
  ["session_invalid", "errors.unauthorized", ["الجلسة منتهية أو غير صالحة","Session expired or invalid","سیشن ختم یا غلط ہے","সেশনের মেয়াদ শেষ বা অবৈধ","सत्र समाप्त या अमान्य","سیشن ختم ہو گیا ہے یا درست نہیں","সেশনের মেয়াদ শেষ বা সেশনটি অকার্যকর","सेशन खत्म हो गया है या सही नहीं है","സെഷൻ കാലഹരണപ്പെട്ടു അല്ലെങ്കിൽ അസാധുവാണ്","Nag-expire o hindi wasto ang session","Sesi telah berakhir atau tidak valid","सत्र सकियो वा अमान्य छ","ክፍለ-ጊዜው አልፏል ወይም ልክ አይደለም","Oturum sona erdi veya geçersiz"]],
  ["too_many_requests", "errors.too_many_requests", ["تجاوزت الحد المسموح من الطلبات. حاول لاحقاً.","Too many requests. Try again later.","بہت زیادہ درخواستیں۔ بعد میں کوشش کریں۔","অনেক বেশি অনুরোধ। পরে চেষ্টা করুন।","बहुत अधिक अनुरोध। बाद में पुनः प्रयास करें।","آپ نے مقررہ حد سے زیادہ درخواستیں بھیجیں۔ بعد میں کوشش کریں۔","आपने तय सीमा से ज़्यादा अनुरोध भेजे। बाद में फिर कोशिश करें।","ഒരുപാട് അഭ്യർത്ഥനകൾ. പിന്നീട് വീണ്ടും ശ്രമിക്കുക.","Masyadong maraming kahilingan. Subukan ulit mamaya.","Terlalu banyak permintaan. Coba lagi nanti.","धेरै अनुरोधहरू। पछि फेरि प्रयास गर्नुहोस्।","ከተፈቀደው በላይ ብዙ ጥያቄዎችን ልከዋል። ቆይተው እንደገና ይሞክሩ።","İzin verilen istek sınırını aştınız. Daha sonra tekrar deneyin."]],
  ["too_many_attempts", "errors.too_many_requests", ["محاولات كثيرة. حاول لاحقاً.","Too many attempts. Try again later.","بہت زیادہ کوششیں۔ بعد میں کوشش کریں۔","অনেক বেশি চেষ্টা। পরে চেষ্টা করুন।","बहुत अधिक प्रयास। बाद में पुनः प्रयास करें।","बहुत ज़्यादा कोशिशें। बाद में फिर कोशिश करें।","ഒരുപാട് ശ്രമങ്ങൾ. പിന്നീട് വീണ്ടും ശ്രമിക്കുക.","Masyadong maraming pagsubok. Subukan ulit mamaya.","Terlalu banyak percobaan. Coba lagi nanti.","धेरै प्रयासहरू। पछि फेरि प्रयास गर्नुहोस्।","በጣም ብዙ ሙከራዎች። ቆይተው እንደገና ይሞክሩ።","Çok fazla deneme yaptınız. Daha sonra tekrar deneyin."]],
  ["too_many_uploads", "errors.too_many_requests", ["تجاوزت حد رفع الملفات. حاول لاحقاً.","Upload limit exceeded. Try again later.","اپ لوڈ کی حد ختم۔ بعد میں کوشش کریں۔","আপলোডের সীমা অতিক্রান্ত। পরে চেষ্টা করুন।","अपलोड सीमा पार। बाद में पुनः प्रयास करें।","آپ فائلیں اپ لوڈ کرنے کی حد سے آگے نکل گئے۔ بعد میں کوشش کریں۔","आपने फ़ाइलें अपलोड करने की सीमा पार कर ली। बाद में फिर कोशिश करें।","അപ്‌ലോഡ് പരിധി കവിഞ്ഞു. പിന്നീട് വീണ്ടും ശ്രമിക്കുക.","Lumampas ka na sa limit ng pag-upload. Subukan ulit mamaya.","Batas unggahan file terlampaui. Coba lagi nanti.","अपलोड सीमा पार गरियो। पछि फेरि प्रयास गर्नुहोस्।","የፋይል መስቀያ ገደብ አልፈዋል። ቆይተው እንደገና ይሞክሩ።","Dosya yükleme sınırını aştınız. Daha sonra tekrar deneyin."]],
  ["busy_queue", "errors.busy", ["الضغط على الموقع عالٍ الآن، وأنت في الانتظار. أعد المحاولة بعد لحظات.","The site is very busy right now and you are in line. Please try again in a moment.","سائٹ پر اس وقت بہت دباؤ ہے اور آپ قطار میں ہیں۔ چند لمحوں بعد دوبارہ کوشش کریں۔","সাইটে এখন খুব চাপ, আপনি অপেক্ষায় আছেন। কিছুক্ষণ পর আবার চেষ্টা করুন।","साइट पर अभी बहुत भीड़ है और आप कतार में हैं। कुछ पल बाद फिर कोशिश करें।","സൈറ്റിൽ ഇപ്പോൾ വലിയ തിരക്കാണ്, നിങ്ങൾ ക്യൂവിലാണ്. അൽപസമയത്തിനുശേഷം വീണ്ടും ശ്രമിക്കുക.","Napakaraming gumagamit ngayon at nasa pila ka. Subukang muli maya-maya.","Situs sedang sangat sibuk dan Anda sedang mengantre. Coba lagi sebentar lagi.","साइटमा अहिले धेरै भीड छ र तपाईं लाइनमा हुनुहुन्छ। केही क्षणपछि फेरि प्रयास गर्नुहोस्।","ጣቢያው አሁን በጣም ተጨናንቋል፤ እርስዎ በሰልፍ ላይ ነዎት። ከጥቂት ጊዜ በኋላ እንደገና ይሞክሩ።","Site şu anda çok yoğun ve sıradasınız. Lütfen birazdan tekrar deneyin."]],
  ["invalid_status", "errors.invalid_status", ["حالة غير صحيحة","Invalid status","غلط حیثیت","অবৈধ অবস্থা","अमान्य स्थिति","اسٹیٹس درست نہیں","অবস্থা সঠিক নয়","स्थिति सही नहीं है","അസാധുവായ നില","Hindi wasto ang status","Status tidak valid","स्थिति गलत छ","ልክ ያልሆነ ሁኔታ","Geçersiz durum"]],
  ["must_complete_first", "errors.invalid_status", ["يجب اكتمال الطلب قبل التقييم","Request must be completed before review","جائزے سے پہلے درخواست مکمل ہونی چاہیے","পর্যালোচনার আগে অনুরোধটি সম্পূর্ণ হতে হবে","समीक्षा से पहले अनुरोध पूरा होना चाहिए","The request must be completed before rating","ریٹنگ سے پہلے درخواست مکمل ہونا ضروری ہے","রেটিং দেওয়ার আগে অনুরোধটি সম্পন্ন হতে হবে","रेटिंग से पहले अनुरोध पूरा होना ज़रूरी है","റേറ്റ് ചെയ്യുന്നതിന് മുമ്പ് അഭ്യർത്ഥന പൂർത്തിയാകണം","Kailangang makumpleto muna ang kahilingan bago mag-review","Permintaan harus selesai sebelum diberi ulasan","मूल्याङ्कन गर्नुअघि अनुरोध पूरा हुनुपर्छ","ከመገምገምዎ በፊት ጥያቄው መጠናቀቅ አለበት","Değerlendirmeden önce talebin tamamlanması gerekir"]],
  ["badge_not_approved_yet", "errors.invalid_status", ["لا يمكن الدفع قبل موافقة الإدارة","Cannot pay before admin approval","ایڈمن منظوری سے پہلے ادائیگی ممکن نہیں","অ্যাডমিন অনুমোদনের আগে পেমেন্ট সম্ভব নয়","एडमिन की मंजूरी से पहले भुगतान संभव नहीं","You cannot pay before the administration approves","انتظامیہ کی منظوری سے پہلے ادائیگی نہیں ہو سکتی","প্রশাসনের অনুমোদনের আগে পেমেন্ট করা যাবে না","एडमिन की मंज़ूरी से पहले भुगतान नहीं हो सकता","അഡ്മിന്റെ അനുമതിക്ക് മുമ്പ് പണം നൽകാനാവില്ല","Hindi puwedeng magbayad hangga't hindi pa inaaprubahan ng admin","Tidak dapat membayar sebelum persetujuan admin","प्रशासनको स्वीकृतिअघि भुक्तानी गर्न सकिँदैन","አስተዳደሩ ከማጽደቁ በፊት መክፈል አይቻልም","Yönetim onaylamadan ödeme yapılamaz"]],
  ["badge_wrong_state", "errors.invalid_status", ["لا يمكن تنفيذ هذا الإجراء في الحالة الحالية","Action not allowed in current state","موجودہ حالت میں یہ عمل ممکن نہیں","বর্তমান অবস্থায় এই কাজ অনুমোদিত নয়","वर्तमान स्थिति में यह कार्य अनुमत नहीं","This action is not allowed in the current state","বর্তমান অবস্থায় এই কাজটি করা যাবে না","मौजूदा स्थिति में यह काम नहीं किया जा सकता","നിലവിലെ അവസ്ഥയിൽ നടപടി അനുവദനീയമല്ല","Hindi puwedeng gawin ang aksyong ito sa kasalukuyang status","Tindakan ini tidak dapat dilakukan pada status saat ini","हालको अवस्थामा यो काम गर्न सकिँदैन","በአሁኑ ሁኔታ ይህን እርምጃ መውሰድ አይቻልም","Bu işlem mevcut durumda yapılamaz"]],
  ["ad_not_approved_yet", "errors.invalid_status", ["لا يمكن الدفع قبل موافقة الإدارة","Cannot pay before admin approval","ایڈمن منظوری سے پہلے ادائیگی ممکن نہیں","অ্যাডমিন অনুমোদনের আগে পেমেন্ট সম্ভব নয়","एडमिन की मंजूरी से पहले भुगतान संभव नहीं","You cannot pay before the administration approves","انتظامیہ کی منظوری سے پہلے ادائیگی نہیں ہو سکتی","প্রশাসনের অনুমোদনের আগে পেমেন্ট করা যাবে না","एडमिन की मंज़ूरी से पहले भुगतान नहीं हो सकता","അഡ്മിന്റെ അനുമതിക്ക് മുമ്പ് പണം നൽകാനാവില്ല","Hindi puwedeng magbayad hangga't hindi pa inaaprubahan ng admin","Tidak dapat membayar sebelum persetujuan admin","प्रशासनको स्वीकृतिअघि भुक्तानी गर्न सकिँदैन","አስተዳደሩ ከማጽደቁ በፊት መክፈል አይቻልም","Yönetim onaylamadan ödeme yapılamaz"]],
  ["ad_wrong_state", "errors.invalid_status", ["لا يمكن تنفيذ هذا الإجراء في الحالة الحالية","Action not allowed in current state","موجودہ حالت میں یہ عمل ممکن نہیں","বর্তমান অবস্থায় এই কাজ অনুমোদিত নয়","वर्तमान स्थिति में यह कार्य अनुमत नहीं","This action is not allowed in the current state","বর্তমান অবস্থায় এই কাজটি করা যাবে না","मौजूदा स्थिति में यह काम नहीं किया जा सकता","നിലവിലെ അവസ്ഥയിൽ നടപടി അനുവദനീയമല്ല","Hindi puwedeng gawin ang aksyong ito sa kasalukuyang status","Tindakan ini tidak dapat dilakukan pada status saat ini","हालको अवस्थामा यो काम गर्न सकिँदैन","በአሁኑ ሁኔታ ይህን እርምጃ መውሰድ አይቻልም","Bu işlem mevcut durumda yapılamaz"]],
  ["cannot_cancel_now", "errors.invalid_status", ["لا يمكن الإلغاء في الحالة الحالية","Cannot cancel in current state","موجودہ حالت میں منسوخ نہیں کیا جا سکتا","বর্তমান অবস্থায় বাতিল করা যাবে না","वर्तमान स्थिति में रद्द नहीं किया जा सकता","This cannot be cancelled in the current state","मौजूदा स्थिति में रद्द नहीं किया जा सकता","നിലവിലെ അവസ്ഥയിൽ റദ്ദാക്കാനാവില്ല","Hindi puwedeng kanselahin sa kasalukuyang status","Tidak dapat dibatalkan pada status saat ini","हालको अवस्थामा रद्द गर्न सकिँदैन","አሁን ባለው ሁኔታ ውስጥ መሰረዝ አይቻልም","Mevcut durumda iptal edilemez"]],
  ["current_password_wrong", "errors.current_password_wrong", ["كلمة المرور الحالية غير صحيحة","Current password is incorrect","موجودہ پاس ورڈ غلط ہے","বর্তমান পাসওয়ার্ড ভুল","वर्तमान पासवर्ड गलत है","मौजूदा पासवर्ड गलत है","നിലവിലെ പാസ്‌വേഡ് തെറ്റാണ്","Hindi tama ang kasalukuyang password","Kata sandi saat ini salah","हालको पासवर्ड गलत छ","የአሁኑ የይለፍ ቃል የተሳሳተ ነው","Mevcut şifre yanlış"]],
  ["account_inactive", "errors.account_inactive", ["حسابك غير مفعل","Your account is inactive","آپ کا اکاؤنٹ غیر فعال ہے","আপনার অ্যাকাউন্ট নিষ্ক্রিয়","आपका खाता निष्क्रिय है","आपका खाता चालू नहीं है","നിങ്ങളുടെ അക്കൗണ്ട് സജീവമല്ല","Hindi pa aktibo ang iyong account","Akun Anda tidak aktif","तपाईंको खाता निष्क्रिय छ","መለያዎ አልነቃም","Hesabınız etkin değil"]],
  ["verification_required", "errors.verification_required", ["أكمل التحقق المطلوب من حسابك في صفحة التوثيق للمتابعة.","Complete the required account verification on the verification page to continue.","جاری رکھنے کے لیے تصدیق کے صفحے پر اپنے اکاؤنٹ کی مطلوبہ تصدیق مکمل کریں۔","চালিয়ে যেতে যাচাইকরণ পৃষ্ঠায় আপনার অ্যাকাউন্টের প্রয়োজনীয় যাচাইকরণ সম্পূর্ণ করুন।","जारी रखने के लिए सत्यापन पेज पर अपने खाते का आवश्यक सत्यापन पूरा करें।","തുടരാൻ, സ്ഥിരീകരണ പേജിൽ നിങ്ങളുടെ അക്കൗണ്ടിന് ആവശ്യമായ സ്ഥിരീകരണം പൂർത്തിയാക്കുക.","Kumpletuhin ang kinakailangang pag-verify ng iyong account sa verification page para magpatuloy.","Selesaikan verifikasi akun yang diperlukan di halaman verifikasi untuk melanjutkan.","अगाडि बढ्न प्रमाणीकरण पृष्ठमा तपाईंको खाताको आवश्यक प्रमाणीकरण पूरा गर्नुहोस्।","ለመቀጠል በማረጋገጫ ገጹ ላይ የሚያስፈልገውን የመለያ ማረጋገጫ ያጠናቅቁ።","Devam etmek için doğrulama sayfasında hesabınız için gerekli doğrulamayı tamamlayın."]],
  ["badge_already_in_flight", "errors.conflict", ["لديك طلب نشط لهذه الشارة بالفعل","You already have an open request for this badge","اس بیج کے لیے آپ کی پہلے سے درخواست موجود ہے","এই ব্যাজের জন্য আপনার ইতিমধ্যে একটি অনুরোধ রয়েছে","इस बैज के लिए आपका पहले से अनुरोध है","اس بیج کے لیے آپ کی ایک درخواست پہلے سے جاری ہے","इस बैज के लिए आपका एक अनुरोध पहले से चल रहा है","ഈ ബാഡ്ജിനായി നിങ്ങൾക്ക് ഇതിനകം ഒരു സജീവ അഭ്യർത്ഥനയുണ്ട്","May aktibo ka nang kahilingan para sa badge na ito","Anda sudah memiliki permintaan aktif untuk lencana ini","यो ब्याजका लागि तपाईंको एउटा सक्रिय अनुरोध पहिले नै छ","ለዚህ ባጅ ንቁ ጥያቄ አስቀድመው አለዎት","Bu rozet için zaten etkin bir talebiniz var"]],
  ["invalid_credentials", "auth.invalid_credentials", ["بيانات الدخول غير صحيحة","Invalid credentials","غلط لاگ ان معلومات","ভুল লগইন তথ্য","अमान्य प्रमाण-पत्र","Incorrect sign-in details","لاگ ان کی معلومات درست نہیں","लॉग इन जानकारी सही नहीं है","ലോഗിൻ വിവരങ്ങൾ തെറ്റാണ്","Mali ang mga detalye sa pag-sign in","Data masuk tidak benar","साइन इन विवरण गलत छ","የመግቢያ መረጃ ትክክል አይደለም","Giriş bilgileri yanlış"]],
  ["account_blocked", "auth.account_blocked", ["حسابك محظور","Your account is blocked","آپ کا اکاؤنٹ بلاک ہے","আপনার অ্যাকাউন্ট ব্লক করা হয়েছে","आपका खाता ब्लॉक है","നിങ്ങളുടെ അക്കൗണ്ട് ബ്ലോക്ക് ചെയ്തിരിക്കുന്നു","Naka-block ang iyong account","Akun Anda diblokir","तपाईंको खाता ब्लक गरिएको छ","መለያዎ ታግዷል","Hesabınız engellendi"]],
  ["email_taken", "auth.identity_in_use_hint", ["البريد مسجل مسبقاً","Email already registered","ای میل پہلے سے رجسٹرڈ ہے","ইমেইল ইতিমধ্যে নিবন্ধিত","ईमेल पहले से पंजीकृत","ईमेल पहले से रजिस्टर्ड है","ഇമെയിൽ ഇതിനകം രജിസ്റ്റർ ചെയ്തിരിക്കുന്നു","Nakarehistro na ang email na ito","Email sudah terdaftar","यो इमेल पहिले नै दर्ता भइसकेको छ","ኢሜይል አስቀድሞ ተመዝግቧል","Bu e-posta zaten kayıtlı"]],
  ["username_taken", "auth.identity_in_use_hint", ["اسم المستخدم مسجل مسبقاً","Username already taken","یوزر نام پہلے سے لیا گیا ہے","ব্যবহারকারীর নাম ইতিমধ্যে নেওয়া হয়েছে","उपयोगकर्ता नाम पहले से लिया गया","صارف نام پہلے سے رجسٹرڈ ہے","उपयोगकर्ता नाम पहले से रजिस्टर्ड है","ഈ ഉപയോക്തൃനാമം ഇതിനകം രജിസ്റ്റർ ചെയ്തിട്ടുണ്ട്","Ginagamit na ang username na ito","Nama pengguna sudah terdaftar","प्रयोगकर्ता नाम पहिले नै लिइएको छ","የተጠቃሚ ስም ቀድሞውኑ ተወስዷል","Bu kullanıcı adı zaten alınmış"]],
  ["phone_taken", "auth.identity_in_use_hint", ["الهاتف مسجل مسبقاً","Phone already registered","فون پہلے سے رجسٹرڈ ہے","ফোন ইতিমধ্যে নিবন্ধিত","फ़ोन पहले से पंजीकृत","फ़ोन नंबर पहले से रजिस्टर्ड है","ഈ ഫോൺ നമ്പർ ഇതിനകം രജിസ്റ്റർ ചെയ്തിട്ടുണ്ട്","Nakarehistro na ang numerong ito","Nomor ponsel sudah terdaftar","यो फोन नम्बर पहिले नै दर्ता भइसकेको छ","ይህ ስልክ ቁጥር ቀድሞ ተመዝግቧል","Bu telefon numarası zaten kayıtlı"]],
  ["facebook_taken", "auth.identity_in_use_hint", ["حساب فيسبوك مسجل مسبقاً","Facebook account already linked","فیس بک اکاؤنٹ پہلے سے منسلک","ফেসবুক অ্যাকাউন্ট ইতিমধ্যে যুক্ত","फेसबुक खाता पहले से जुड़ा","فیس بک اکاؤنٹ پہلے سے رجسٹرڈ ہے","फ़ेसबुक खाता पहले से रजिस्टर्ड है","ഈ ഫേസ്ബുക്ക് അക്കൗണ്ട് ഇതിനകം രജിസ്റ്റർ ചെയ്തിട്ടുണ്ട്","Nakarehistro na ang Facebook account na ito","Akun Facebook sudah terdaftar","फेसबुक खाता पहिले नै लिंक गरिएको छ","የፌስቡክ መለያ ቀድሞውኑ ተገናኝቷል","Bu Facebook hesabı zaten kayıtlı"]],
  ["need_one_identifier", "auth.identifiers_hint", ["يجب إدخال طريقة دخول واحدة على الأقل (اسم مستخدم / جوال / بريد / فيسبوك)","Provide at least one sign-in identifier (username / phone / email / facebook)","کم از کم ایک شناختی طریقہ درج کریں","অন্তত একটি সাইন-ইন পরিচয় দিন","कम से कम एक साइन-इन पहचान दें","Enter at least one sign-in method (username / phone / email / Facebook)","لاگ ان کا کم از کم ایک طریقہ درج کریں (صارف نام / موبائل / ای میل / فیس بک)","অন্তত একটি সাইন-ইন পদ্ধতি দিন (ব্যবহারকারীর নাম / ফোন / ইমেইল / ফেসবুক)","लॉग इन का कम से कम एक तरीका दर्ज करें (उपयोगकर्ता नाम / मोबाइल / ईमेल / फ़ेसबुक)","കുറഞ്ഞത് ഒരു ലോഗിൻ ഐഡന്റിഫയർ നൽകുക (ഉപയോക്തൃനാമം / ഫോൺ / ഇമെയിൽ / ഫേസ്ബുക്ക്)","Maglagay ng kahit isang paraan ng pag-sign in (username / mobile / email / Facebook)","Masukkan minimal satu cara masuk (nama pengguna / ponsel / email / Facebook)","कम्तीमा एउटा साइन इन तरिका हाल्नुहोस् (प्रयोगकर्ता नाम / फोन / इमेल / फेसबुक)","ቢያንስ አንድ የመግቢያ መታወቂያ (የተጠቃሚ ስም / ስልክ / ኢሜይል / ፌስቡክ) ያቅርቡ","En az bir giriş yöntemi girmelisiniz (kullanıcı adı / telefon / e-posta / Facebook)"]],
  ["provider_phone_required", "auth.provider_phone_required", ["أدخل رقم جوال صالح للتسجيل كمقدم خدمة","Enter a valid phone number to register as a service provider","خدمت فراہم کنندہ کے طور پر رجسٹر کرنے کے لیے درست فون نمبر درج کریں","সেবা প্রদানকারী হিসেবে নিবন্ধন করতে একটি সঠিক ফোন নম্বর দিন","सेवा प्रदाता के रूप में पंजीकरण के लिए सही फ़ोन नंबर दर्ज करें","خدمت فراہم کنندہ کے طور پر رجسٹر ہونے کے لیے درست موبائل نمبر درج کریں","সেবাদাতা হিসেবে নিবন্ধন করতে একটি সঠিক মোবাইল নম্বর দিন","सेवा प्रदाता के रूप में रजिस्टर करने के लिए सही मोबाइल नंबर दर्ज करें","ഒരു സേവന ദാതാവായി രജിസ്റ്റർ ചെയ്യാനായി സാധുവായ ഫോൺ നമ്പർ നൽകുക","Maglagay ng wastong numero ng mobile para magparehistro bilang service provider","Masukkan nomor ponsel yang valid untuk mendaftar sebagai penyedia layanan","सेवा प्रदायकको रूपमा दर्ता गर्न मान्य फोन नम्बर प्रविष्ट गर्नुहोस्","እንደ አገልግሎት ሰጪ ለመመዝገብ ትክክለኛ የሞባይል ቁጥር ያስገቡ","Hizmet veren olarak kayıt olmak için geçerli bir cep telefonu numarası girin"]],
  ["provider_area_required", "auth.provider_area_required", ["اختر المدينة والحي الذي تعمل فيه","Choose the city and neighborhood where you work","وہ شہر اور محلہ منتخب کریں جہاں آپ کام کرتے ہیں","আপনি যে শহর ও এলাকায় কাজ করেন তা বেছে নিন","वह शहर और इलाका चुनें जहाँ आप काम करते हैं","നിങ്ങൾ ജോലി ചെയ്യുന്ന നഗരവും അയൽപക്കവും തിരഞ്ഞെടുക്കുക","Piliin ang lungsod at kapitbahayan kung saan ka nagtatrabaho","Pilih kota dan lingkungan tempat Anda bekerja","तपाईं काम गर्ने शहर र टोल छान्नुहोस्","የሚሠሩበትን ከተማና አካባቢ ይምረጡ","Çalıştığınız şehri ve mahalleyi seçin"]],
  ["provider_services_required", "provider.services_required", ["اختر المهنة وخدمة واحدة على الأقل من خدماتها","Choose a profession and at least one of its services","پیشہ اور اس کی کم از کم ایک خدمت منتخب کریں","একটি পেশা এবং তার অন্তত একটি সেবা বেছে নিন","एक पेशा और उसकी कम से कम एक सेवा चुनें","ഒരു തൊഴിൽ തിരഞ്ഞെടുത്ത് അതിലെ ഒരു സേവനമെങ്കിലും തിരഞ്ഞെടുക്കുക","Pumili ng propesyon at kahit isa sa mga serbisyo nito","Pilih profesi dan minimal satu layanannya","एउटा पेशा र त्यसका कम्तीमा एउटा सेवा छान्नुहोस्","ሙያ እና ቢያንስ ከአገልግሎቶቹ አንዱን ይምረጡ","Bir meslek ve bu mesleğe ait en az bir hizmet seçin"]],
  ["request_not_found", "request.not_found", ["الطلب غير موجود","Request not found","درخواست نہیں ملی","অনুরোধ পাওয়া যায়নি","अनुरोध नहीं मिला","അഭ്യർത്ഥന കണ്ടെത്തിയില്ല","Hindi natagpuan ang kahilingan","Permintaan tidak ditemukan","अनुरोध फेला परेन","ጥያቄ አልተገኘም","Talep bulunamadı"]],
  ["request_not_open", "request.no_longer_open", ["الطلب لم يعد مفتوحاً","This request is no longer open","یہ درخواست اب کھلی نہیں","এই অনুরোধটি আর খোলা নেই","यह अनुरोध अब खुला नहीं है","ഈ അഭ്യർത്ഥന ഇപ്പോൾ തുറന്ന നിലയിലല്ല","Hindi na bukas ang kahilingang ito","Permintaan ini tidak lagi terbuka","यो अनुरोध अब खुला छैन","ይህ ጥያቄ ከአሁን በኋላ ክፍት አይደለም","Bu talep artık açık değil"]],
  ["offer_not_found", "offer.not_found", ["العرض غير موجود","Offer not found","پیشکش نہیں ملی","অফার পাওয়া যায়নি","ऑफ़र नहीं मिला","ഓഫർ കണ്ടെത്തിയില്ല","Hindi natagpuan ang alok","Penawaran tidak ditemukan","प्रस्ताव फेला परेन","የዋጋ ሀሳቡ አልተገኘም","Teklif bulunamadı"]],
  ["phone_invalid", "auth.phone_invalid", ["رقم الجوال غير صحيح. اكتبه بعشرة أرقام يبدأ بـ 05، مثل 0512345678","The mobile number is not valid. Enter 10 digits starting with 05, e.g. 0512345678","موبائل نمبر درست نہیں۔ 05 سے شروع ہونے والے 10 ہندسے لکھیں، جیسے 0512345678","মোবাইল নম্বর সঠিক নয়। 05 দিয়ে শুরু ১০ অঙ্ক লিখুন, যেমন 0512345678","मोबाइल नंबर सही नहीं है। 05 से शुरू होने वाले 10 अंक लिखें, जैसे 0512345678","മൊബൈൽ നമ്പർ സാധുവല്ല. 05-ൽ തുടങ്ങുന്ന 10 അക്കങ്ങൾ നൽകുക, ഉദാഹരണത്തിന് 0512345678","Mali ang numero ng mobile. Ilagay ang 10 digit na nagsisimula sa 05, halimbawa 0512345678","Nomor ponsel tidak valid. Masukkan 10 digit yang dimulai dengan 05, misalnya 0512345678","मोबाइल नम्बर गलत छ। 05 बाट सुरु हुने 10 अङ्क लेख्नुहोस्, जस्तै 0512345678","የሞባይል ስልክ ቁጥር ልክ አይደለም። በ05 የሚጀምሩ 10 አሃዞችን ያስገቡ፣ ለምሳሌ 0512345678","Cep telefonu numarası geçersiz. 05 ile başlayan 10 haneli numarayı girin, örneğin 0512345678"]],
  ["sms_failed", "auth.sms_failed", ["تعذر إرسال رمز التحقق. تأكد من رقم الجوال وحاول بعد قليل","The verification code could not be sent. Check the number and try again shortly","تصدیقی کوڈ نہیں بھیجا جا سکا۔ نمبر چیک کریں اور تھوڑی دیر بعد کوشش کریں","যাচাইকরণ কোড পাঠানো যায়নি। নম্বর দেখে একটু পরে চেষ্টা করুন","सत्यापन कोड नहीं भेजा जा सका। नंबर जाँचें और थोड़ी देर बाद कोशिश करें","സ്ഥിരീകരണ കോഡ് അയയ്ക്കാൻ കഴിഞ്ഞില്ല. മൊബൈൽ നമ്പർ പരിശോധിച്ച് അൽപസമയത്തിനു ശേഷം വീണ്ടും ശ്രമിക്കുക","Hindi maipadala ang verification code. Tiyaking tama ang numero ng mobile at subukan ulit mamaya","Kode verifikasi tidak dapat dikirim. Periksa nomor ponsel dan coba lagi sebentar lagi","प्रमाणीकरण कोड पठाउन सकिएन। मोबाइल नम्बर जाँच गरी केही बेरपछि फेरि प्रयास गर्नुहोस्","የማረጋገጫ ኮድ ሊላክ አልቻለም። ቁጥሩን ይፈትሹና በቅርቡ እንደገና ይሞክሩ","Doğrulama kodu gönderilemedi. Telefon numaranızı kontrol edip biraz sonra tekrar deneyin"]],
  ["sms_unavailable", "auth.sms_unavailable", ["استعادة كلمة المرور بالجوال غير متاحة حاليًا. تواصل مع الإدارة","Password recovery by phone is not available yet. Contact the administration","فون کے ذریعے پاس ورڈ بحالی ابھی دستیاب نہیں۔ انتظامیہ سے رابطہ کریں","ফোনে পাসওয়ার্ড পুনরুদ্ধার এখনো চালু নেই। প্রশাসনের সাথে যোগাযোগ করুন","फ़ोन से पासवर्ड वापसी अभी उपलब्ध नहीं है। प्रशासन से संपर्क करें","Password recovery by phone is currently unavailable. Contact the administration","فون کے ذریعے پاس ورڈ کی بحالی فی الحال دستیاب نہیں۔ انتظامیہ سے رابطہ کریں","মোবাইলে পাসওয়ার্ড পুনরুদ্ধার এখন চালু নেই। প্রশাসনের সাথে যোগাযোগ করুন","मोबाइल से पासवर्ड रीसेट करना अभी उपलब्ध नहीं है। एडमिन से संपर्क करें","ഫോൺ വഴി പാസ്‌വേഡ് വീണ്ടെടുക്കൽ നിലവിൽ ലഭ്യമല്ല. അഡ്മിനുമായി ബന്ധപ്പെടുക","Hindi pa available ang pag-recover ng password gamit ang mobile. Makipag-ugnayan sa admin","Pemulihan kata sandi melalui ponsel saat ini belum tersedia. Hubungi admin","मोबाइलबाट पासवर्ड रिकभरी हाल उपलब्ध छैन। प्रशासनलाई सम्पर्क गर्नुहोस्","በስልክ የይለፍ ቃል መልሶ ማግኘት በአሁኑ ጊዜ አይቻልም። አስተዳደሩን ያነጋግሩ","Telefonla şifre sıfırlama şu anda kullanılamıyor. Yönetimle iletişime geçin"]],
  ["role_change_active_jobs", "auth.role_change_active_jobs", ["لديك طلبات جارية كمقدم خدمة. أكملها أو ألغها أولًا، ثم غيّر نوع الحساب.","You have jobs in progress as a provider. Finish or cancel them first, then change the account type.","بطور فراہم کنندہ آپ کے کام جاری ہیں۔ پہلے انہیں مکمل یا منسوخ کریں، پھر اکاؤنٹ کی قسم بدلیں۔","প্রদানকারী হিসেবে আপনার কাজ চলছে। আগে সেগুলো শেষ বা বাতিল করুন, তারপর অ্যাকাউন্টের ধরন বদলান।","प्रदाता के रूप में आपके काम चल रहे हैं। पहले उन्हें पूरा या रद्द करें, फिर खाते का प्रकार बदलें।","You have requests in progress as a service provider. Complete or cancel them first, then change the account type.","خدمت فراہم کنندہ کے طور پر آپ کی کچھ درخواستیں جاری ہیں۔ پہلے انہیں مکمل یا منسوخ کریں، پھر اکاؤنٹ کی قسم بدلیں۔","সেবাদাতা হিসেবে আপনার কিছু অনুরোধের কাজ চলছে। আগে সেগুলো শেষ বা বাতিল করুন, তারপর অ্যাকাউন্টের ধরন বদলান।","सेवा प्रदाता के रूप में आपके कुछ अनुरोध चल रहे हैं। पहले उन्हें पूरा या रद्द करें, फिर खाते का प्रकार बदलें।","സേവന ദാതാവ് എന്ന നിലയിൽ നിങ്ങൾക്ക് നടന്നുകൊണ്ടിരിക്കുന്ന അഭ്യർത്ഥനകളുണ്ട്. ആദ്യം അവ പൂർത്തിയാക്കുകയോ റദ്ദാക്കുകയോ ചെയ്യുക, തുടർന്ന് അക്കൗണ്ട് തരം മാറ്റുക.","May mga kasalukuyang kahilingan ka bilang service provider. Tapusin o kanselahin muna ang mga ito, saka palitan ang uri ng account.","Anda memiliki permintaan yang sedang berjalan sebagai penyedia layanan. Selesaikan atau batalkan dulu, lalu ubah jenis akun.","सेवा प्रदायकको रूपमा तपाईंका अनुरोधहरू चलिरहेका छन्। पहिले तिनलाई पूरा वा रद्द गर्नुहोस्, त्यसपछि खाताको प्रकार बदल्नुहोस्।","እንደ አገልግሎት ሰጪ በሂደት ላይ ያሉ ጥያቄዎች አሉዎት። መጀመሪያ ያጠናቅቋቸው ወይም ይሰርዟቸው፤ ከዚያ የመለያውን አይነት ይቀይሩ።","Hizmet veren olarak devam eden talepleriniz var. Önce bunları tamamlayın veya iptal edin, ardından hesap türünü değiştirin."]],
  ["role_change_open_requests", "auth.role_change_open_requests", ["لديك طلبات خدمة مفتوحة. اختر «كلاهما» لتبقى قادرًا على متابعتها، أو أكملها أولًا.","You have open service requests. Choose “Both” to keep following them, or finish them first.","آپ کی خدمت کی درخواستیں کھلی ہیں۔ انہیں جاری رکھنے کے لیے «دونوں» منتخب کریں، یا پہلے مکمل کریں۔","আপনার সেবা অনুরোধ খোলা আছে। সেগুলো চালিয়ে যেতে “উভয়” বেছে নিন, বা আগে শেষ করুন।","आपके सेवा अनुरोध खुले हैं। उन्हें जारी रखने के लिए “दोनों” चुनें, या पहले पूरा करें।","آپ کی خدمت کی درخواستیں کھلی ہیں۔ ان کی پیروی جاری رکھنے کے لیے «دونوں» منتخب کریں، یا پہلے انہیں مکمل کریں۔","আপনার খোলা সেবার অনুরোধ আছে। সেগুলো চালিয়ে যেতে «উভয়» বেছে নিন, অথবা আগে সেগুলো শেষ করুন।","आपके सेवा अनुरोध खुले हैं। उन्हें देखते रहने के लिए «दोनों» चुनें, या पहले उन्हें पूरा करें।","നിങ്ങൾക്ക് തുറന്ന സേവന അഭ്യർത്ഥനകളുണ്ട്. അവ തുടർന്നും പിന്തുടരാൻ «രണ്ടും» തിരഞ്ഞെടുക്കുക, അല്ലെങ്കിൽ ആദ്യം അവ പൂർത്തിയാക്കുക.","May mga bukas kang kahilingan sa serbisyo. Piliin ang «Pareho» para patuloy mo silang masubaybayan, o tapusin muna ang mga ito.","Anda memiliki permintaan layanan yang masih terbuka. Pilih «Keduanya» agar tetap bisa memantaunya, atau selesaikan dulu.","तपाईंका खुला सेवा अनुरोधहरू छन्। तिनलाई पछ्याइरहन «दुवै» छान्नुहोस्, वा पहिले तिनलाई पूरा गर्नुहोस्।","ክፍት የአገልግሎት ጥያቄዎች አሉዎት። መከታተልዎን ለመቀጠል «ሁለቱም»ን ይምረጡ፣ ወይም መጀመሪያ ያጠናቅቋቸው።","Açık hizmet talepleriniz var. Bunları takip etmeye devam etmek için \"İkisi de\" seçeneğini seçin veya önce bunları tamamlayın."]],
  ["account_type_changed", "auth.account_type_changed", ["تم تغيير نوع الحساب","Account type changed","اکاؤنٹ کی قسم بدل گئی","অ্যাকাউন্টের ধরন বদলেছে","खाते का प्रकार बदल गया","അക്കൗണ്ട് തരം മാറ്റി","Napalitan na ang uri ng account","Jenis akun telah diubah","खाताको प्रकार परिवर्तन भयो","የመለያ አይነት ተቀይሯል","Hesap türü değiştirildi"]],
  ["provider_venue_point_required", "auth.provider_venue_point_required", ["حدد موقع مكان تقديم الخدمة على الخريطة","Mark the service venue on the map","نقشے پر خدمت کی جگہ منتخب کریں","মানচিত্রে সেবার স্থান চিহ্নিত করুন","मानचित्र पर सेवा स्थान चुनें","نقشے پر وہ جگہ مقرر کریں جہاں آپ خدمت فراہم کرتے ہیں","नक्शे पर वह जगह चुनें जहाँ आप सेवा देते हैं","മാപ്പിൽ സേവനം നടത്തുന്ന സ്ഥലം അടയാളപ്പെടുത്തുക","Markahan sa mapa ang lugar kung saan ibinibigay ang serbisyo","Tandai lokasi tempat layanan diberikan di peta","नक्सामा सेवा स्थल चिन्ह लगाउनुहोस्","አገልግሎቱ የሚሰጥበትን ቦታ በካርታው ላይ ምልክት ያድርጉ","Hizmetin verileceği yeri haritada işaretleyin"]],
  ["offer_price_invalid", "offer.price_invalid", ["بيانات العرض غير صحيحة: price"]],
  ["providers_only", "offer.providers_only", ["لمقدمي الخدمة فقط","Providers only","صرف فراہم کنندگان کے لیے","শুধুমাত্র প্রদানকারীদের জন্য","केवल प्रदाताओं के लिए"]]
]) {
  errorKeys.set(code, key);
  for (const message of messages) errorMessages.set(message, key);
}

export function apiError(err) {
  const response = err?.response;
  const status = Number(response?.status);
  const data = response?.data;
  let key;

  // 502/503 carry a known server message (e.g. the SMS code could not be sent); other 5xx stay generic.
  if (status >= 500 && !((status === 502 || status === 503) && errorMessages.has(String(data?.message || '').trim()))) key = 'errors.generic';
  if (!key && typeof data?.code === 'string') key = errorKeys.get(data.code);
  if (!key && typeof data?.message === 'string') key = errorMessages.get(data.message.trim());

  const path = typeof err?.config?.url === 'string' ? err.config.url : '';
  if (!key && status === 401 && /^\/auth\/password(?:\?|$)/.test(path)) key = 'errors.current_password_wrong';
  if (!key && status === 401 && /^\/auth\/login(?:\?|$)/.test(path)) key = 'auth.invalid_credentials';
  if (!key && status === 409 && Array.isArray(data?.errors) && data.errors.some(item =>
    ['email', 'phone', 'username', 'facebook_id'].includes(item?.field))) key = 'auth.identity_in_use_hint';
  if (!key && status === 409 && /^\/auth\/register(?:\?|$)/.test(path)) key = 'auth.identity_in_use_hint';
  // The server's own translated refusal (AYK-313): show its reason instead of a general word.
  if (!key && status >= 400 && status < 500 && data?.localized === true && typeof data.message === 'string'
      && data.message.trim() && data.message.length <= 600) return data.message.trim();
  if (!key) key = statusErrorKeys.get(status);
  if (!key && !response && (err?.isAxiosError || ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(err?.code))) key = 'errors.network';
  return i18n.t(key || 'errors.generic');
}

export default api;
