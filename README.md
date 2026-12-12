# تواصل العطا — الإصدار الحالي 1.0.292

المشروع الكامل لتطبيق Android وموقعه وخادم Cloudflare: تواصل اجتماعي عربي
(منشورات، أصدقاء، رسائل، مكالمات صوت وفيديو، قصص، إشعارات) مع قرآن كريم
وأحاديث وأذكار ومواقيت صلاة ورياضة وبث قنوات ويوتيوب.

- Android: `android-native/`، الحزمة `com.alatta.nativeapp`، الإصدار
  `1.0.292` ورقم البناء `392`، Kotlin + Jetpack Compose أصلي بالكامل.
  قناتا توزيع: `direct` (تحديث ذاتي من GitHub Releases) و`appgallery`
  (Huawei Push بدل FCM).
- الموقع: `cloudflare-site/public/`، والخادم: `cloudflare-site/src/worker.js`
  (Cloudflare Worker + Durable Objects + R2).
- البناء والنشر: GitHub Actions — `check-native-build.yml` للفحص،
  و`build-native-release.yml` لبناء APK موقّع ونشر Release عند دفع تغييرات
  `android-native/**` إلى `main`، و`deploy-cloudflare-site.yml` لنشر الموقع
  عند دفع تغييرات `cloudflare-site/**` إلى `main` (يتطلب أسرار Cloudflare
  في إعدادات الريبو؛ من دونها يبقى الموقع الحي كما هو).

## ترتيب نشر تحديثات الأمان (مرحلة 1)

انشر الـ Worker أولًا وتأكد أن النشر نجح، ثم وزّع تحديث التطبيق. النسخ
الجديدة من التطبيق تؤكد المكالمات الواردة من الخادم (`/api/call-verify`)
وترسل توكن الجلسة في هيدر `Authorization` بدل رابط الطلب؛ الخادم يقبل
الهيدر والرابط والمتن معًا أثناء الانتقال حتى لا تنقطع النسخ القديمة.
