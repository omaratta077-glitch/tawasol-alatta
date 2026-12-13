# تواصل العطا — تطبيق أندرويد أصلي

تطبيق **Kotlin + Jetpack Compose** أصلي بالكامل (ليس غلاف WebView للموقع)،
الحزمة `com.alatta.nativeapp`، الإصدار الحالي `1.0.292` (versionCode ‏392)،
minSdk ‏26 وtargetSdk ‏36.

## الميزات الحالية

- حسابات: إنشاء حساب وتسجيل دخول (بريد وكلمة سر أو Google)، استعادة جلسة،
  ملف شخصي وخصوصية وحذف حساب.
- تواصل: منشورات صور وفيديو وريلز، تعليقات وتفاعلات، أصدقاء ومتابعة،
  رسائل وقصص وإشعارات، مجموعات وغرف مشاهدة.
- مكالمات صوت وفيديو WebRTC أصلية مع إشعارات FCM/Huawei Push وبطاقة
  مكالمة واردة على شاشة القفل؛ تؤكد المكالمة من الخادم
  (`/api/call-verify`) قبل الرنين أو القبول.
- قرآن كريم (مصحف مدني) وأحاديث وأذكار ومواقيت صلاة وأذان، بموقع تقريبي
  اختياري أو مدينة يدوية.
- رياضة وبث قنوات من صفحات الناشرين الرسمية ويوتيوب بالمشغّل الرسمي.
- تحديث ذاتي من GitHub Releases في قناة `direct`، وقناة `appgallery`
  من دون إذن تثبيت حزم ومع Huawei Push.

توكن الجلسة مشفّر على الجهاز بـ Android Keystore ويُرسل في هيدر
`Authorization` مع هيدر `X-App-Version`؛ الخادم يقبل الطرق القديمة
أثناء الانتقال.

## البناء

البناء الرسمي عبر GitHub Actions في جذر الريبو
(`.github/workflows/check-native-build.yml` و`build-native-release.yml`)
بـ Gradle ‏8.11.1 وتوقيع من GitHub secrets؛ إعدادات Firebase/HMS تأتي
من متغيرات وأسرار GitHub وقت البناء ولا توجد في الريبو.

لا يوجد Gradle wrapper في الريبو بعد. لتوليدته محليًا من نسخة Gradle
موثوقة بنفس الإصدار المستخدم في CI:

```sh
cd android-native
gradle wrapper --gradle-version 8.11.1
```

ثم ارفع `gradlew` و`gradlew.bat` و`gradle/wrapper/` معًا، وتحقق أن
`./gradlew :app:testDebugUnitTest` يعمل قبل الاعتماد عليه.
