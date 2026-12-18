import java.awt.Color
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.File as JFile
import java.util.Base64
import javax.imageio.ImageIO

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val appGalleryBuild = providers.gradleProperty("alatta.distribution").orNull == "appgallery"
// جهّز مجموعة أصول مصغّرة؛ وأبقِ صفحة البداية فقط داخل ملف APK.
val slimMushafAssets by tasks.registering(Sync::class) {
    from("src/main/assets") { exclude("mushaf/pages/**") }
    from("src/main/assets/mushaf/pages/001.svg.gz") { into("mushaf/pages") }
    into(layout.buildDirectory.dir("generated/slimAssets"))
}
val syncLegalAssets by tasks.registering(Copy::class) {
    from(rootProject.file("../cloudflare-site/public")) { include("privacy.html", "terms.html", "data-rights.html", "i18n/en.json") }
    into(layout.buildDirectory.dir("generated/legalAssets/legal"))
}

// أيقونة التطبيق = أيقونة الموقع الزرقاء نفسها: الدفع النصي لا يقبل PNG
// ثنائية، لذا تُولّد الأيقونات وقت البناء من صورة الشعار الأزرق المضمّنة
// نصيًا في AttaBlueLogo.kt (مطابقة بايتًا لصورة atta-logo.svg في الموقع)،
// وتستبدل ملفات PNG القديمة في src/main/res قبل معالجة الموارد.
val generateLauncherIcons by tasks.registering {
    val logoSource = file("src/main/java/com/alatta/nativeapp/AttaBlueLogo.kt")
    val legacySizes = mapOf(
        "mdpi" to 48, "hdpi" to 72, "xhdpi" to 96, "xxhdpi" to 144, "xxxhdpi" to 192
    )
    val foregroundSizes = mapOf(
        "mdpi" to 108, "hdpi" to 162, "xhdpi" to 216, "xxhdpi" to 324, "xxxhdpi" to 432
    )
    val iconOutputs = legacySizes.keys.map { file("src/main/res/mipmap-$it/ic_launcher.png") } +
        foregroundSizes.keys.map { file("src/main/res/drawable-$it/ic_launcher_foreground.png") }
    inputs.file(logoSource)
    outputs.files(iconOutputs)
    doLast {
        val text = logoSource.readText()
        val marker = "ATTA_BLUE_LOGO_JPEG_BASE64: String ="
        val start = text.indexOf(marker)
        if (start < 0) throw GradleException("AttaBlueLogo base64 logo not found; cannot generate launcher icons")
        val base64 = Regex("\"([A-Za-z0-9+/=]+)\"")
            .findAll(text.substring(start + marker.length))
            .joinToString("") { it.groupValues[1] }
        if (base64.isEmpty()) throw GradleException("AttaBlueLogo base64 logo is empty; cannot generate launcher icons")
        val bytes = Base64.getDecoder().decode(base64)
        val logo = ImageIO.read(ByteArrayInputStream(bytes))
            ?: throw GradleException("AttaBlueLogo image could not be decoded; cannot generate launcher icons")
        fun render(canvas: Int, logoSize: Int, target: JFile) {
            val image = BufferedImage(canvas, canvas, BufferedImage.TYPE_INT_ARGB)
            val graphics = image.createGraphics()
            graphics.color = Color.WHITE
            graphics.fillRect(0, 0, canvas, canvas)
            graphics.setRenderingHint(
                RenderingHints.KEY_INTERPOLATION,
                RenderingHints.VALUE_INTERPOLATION_BILINEAR
            )
            graphics.setRenderingHint(
                RenderingHints.KEY_RENDERING,
                RenderingHints.VALUE_RENDER_QUALITY
            )
            val offset = (canvas - logoSize) / 2
            graphics.drawImage(logo, offset, offset, logoSize, logoSize, null)
            graphics.dispose()
            target.parentFile.mkdirs()
            if (!ImageIO.write(image, "png", target)) {
                throw GradleException("Could not write launcher icon ${target.path}")
            }
        }
        // الأيقونة القديمة: صورة الشعار الأزرق كاملة بملء المربع مثل الموقع.
        legacySizes.forEach { (density, size) ->
            render(size, size, file("src/main/res/mipmap-$density/ic_launcher.png"))
        }
        // الأيقونة التكيفية: لوحة 108dp والشعار الكامل داخل منطقة الأمان
        // 66dp في المنتصف على خلفية بيضاء، فلا يقصّ قناع المشغّل النص.
        foregroundSizes.forEach { (density, size) ->
            render(size, size * 66 / 108, file("src/main/res/drawable-$density/ic_launcher_foreground.png"))
        }
    }
}

android {
    namespace = "com.alatta.nativeapp"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.alatta.nativeapp"
        minSdk = 26
        targetSdk = 36
        // الإصدار 1.0.316: مقاسات مطابقة لفيسبوك بمقارنة لقطات عمر الأربع وعدم تكرار الأيقونات وتوحيد المدخلات في التطبيق والموقع بطلب عمر. الإصدار 1.0.315: شكل فيسبوك بطلب عمر (دردشة ماسنجر، ريلز، رئيسية، قائمة) في التطبيق والموقع وعدّاد غير مقروء وتعليم قراءة. الإصدار 1.0.314: إصلاح رنين المكالمات في الخلفية (إشعار نظام دائمًا مع call-request وقناة رنين v3 وتفويض إشعار للنظام حتى يرنّ حتى لو قُتلت العملية، وتنبيه إذن الشاشة الكاملة أندرويد 14+). الإصدار 1.0.313: مزايا ثالثة بطلب عمر (بحث متقدم بفلاتر، وضع ليلي/نهاري محفوظ، قصص 24 ساعة مع حذف قصتي، مجموعات للمحفوظة، تنبيهات مخصصة بالأنواع وكتم مستخدم، رد على تعليق ومنشن @username بإشعار) في الخادم والموقع والتطبيق، وارتفاع فيديو يوتيوب الطولي 85% بدل 60% في مشغّل السحب وحوار المنشور. الإصدار 1.0.312: إصلاح فيديو يوتيوب المنشور (تشغيل تلقائي عند فتح الحوار، تحكم سفلي ظاهر، فيديو أكبر بتمديد 60% طوليًا، زر تدوير للعرض) بعد وقوفه على الصورة المصغرة بلا تشغيل. الإصدار 1.0.311: إصلاح تجهيز يوتيوب داخل الريلز (مهلة أطول، إعادة محاولة تلقائية، بديل تضمين مباشر عند فشل IFrame API) وتصغير شريط تفاعل الريلز والأزرار العلوية لمقاس فيسبوك مع هوامش أمان فوق شريط تنقل النظام بطلب عمر. الإصدار 1.0.310: مشغّل ريلز على طراز فيسبوك بطلب عمر (فيديو بملء الشاشة، شريط تفاعل عمودي جانبي، اسم وكابشن فوق تدرّج، تقدم رفيع أسفل) وإصلاح فيديوهات يوتيوب داخل الريلز (autoPlay عند استدعاء الريلز حتى لا تُحجب أوامر التشغيل). الإصدار 1.0.309: إصلاح فيديوهات الرئيسية والريلز (شريط تفاعل وتحكم دائم أسفل الفيديو بلا تداخل، كتم وتقدم ووقت، تشغيل في الخلفية وPiP في التطبيق والموقع بطلب عمر). الإصدار 1.0.308: مزايا ثانية (تعديل منشوري، إخفاء منشور من الموجز، تثبيت تعليق، جدولة منشورات) وأيقونة تدوير الشاشة للعرض ظاهرة في شريط تحكم يوتيوب السفلي بطلب عمر. الإصدار 1.0.307: إصلاح كسر مقاس فيديو يوتيوب في 1.0.306 (قاعدة iframe#player بـ300% !important حتى لا يصغّر scale الفيديو لثلثه) مع بقاء واجهة يوتيوب بنحو الثلث والفيديو 60%، ونقل الإشعارات إلى شريط التبويبات تحت بشارتها وحذف جرس الهيدر العلوي في التطبيق والموقع بطلب عمر. الإصدار 1.0.306: إعادة أيقونة/تبويب الأصدقاء إلى شريط التبويبات في التطبيق والموقع بشارة طلبات الصداقة، مع بقاء حذف التكرار فقط (الإشعارات في الهيدر فقط والأصدقاء في التبويبات فقط) بتصحيح عمر. الإصدار 1.0.305: تصغير واجهة يوتيوب الداخلية نفسها بمنفذ iframe مضاعف ثلاث مرات ومصغّر بصريًا بالثلث بدل حجب البوستر المرفوض، وحذف أيقونة الأصدقاء من شريط التبويبات وتكرار الإشعارات بين الهيدر والتبويبات في التطبيق والموقع بطلب عمر. الإصدار 1.0.304: حجب واجهة يوتيوب الداخلية دائمًا في شاشة السحب الطولية ببوستر يغطي بداية التشغيل والتبديل وseek والنقر حتى تختفي واجهة يوتيوب ثم ينكشف الفيديو نظيفًا، وحذف أيقونة الأصدقاء من الهيدر العلوي في التطبيق والموقع بطلب عمر. الإصدار 1.0.303: أيقونة التطبيق مطابقة لأيقونة الموقع الزرقاء الكاملة، مولّدة وقت البناء من صورة الشعار المضمّنة نصيًا في AttaBlueLogo.kt (mipmap بكل الكثافات وأيقونة تكيفية داخل منطقة الأمان). الإصدار 1.0.302: فيديو يوتيوب الطولي 60% من الارتفاع وحذف الأزرار فوق الفيديو بطلب عمر، مع بقاء بوستر الإيقاف والتحكم السفلي. الإصدار 1.0.301: الشعار الأزرق/الأبيض المربع في التطبيق والموقع معًا بطلب عمر (لا الشعار الذهبي)، والاسم AL-ATTA بالإنجليزي فقط. الإصدار 1.0.300: تصحيح الهوية إلى AL-ATTA بالإنجليزي فقط وتوحيد الشعار وألوان الدخول بين التطبيق والموقع. الإصدار 1.0.299: بوستر إيقاف يخفي أيقونات ونصوص يوتيوب الداخلية الضخمة الممددة في شاشة السحب مع زر تشغيل مركزي صغير، وتصغير الأزرار العلوية والتحكم السفلي. الإصدار 1.0.298: استطلاعات رأي حقيقية بالتصويت، تثبيت منشور في البروفايل، كتم مستخدم، حفظ مسودة منشور تلقائيًا، ونسخ/مشاركة رابط المنشور خارجيًا. الإصدار 1.0.297: توحيد الاسم والأيقونات مع الموقع وسطح المكتب (اسم عربي وAL-ATTA، شعار وأيقونات هيدر الموقع؛ صُحح في 1.0.300). الإصدار 1.0.296: فيديو يوتيوب الطولي يتمدد لـ70% من الارتفاع، مع زر تدوير ظاهر للعرض وزر مشاركة صغير وتصغير زر الإغلاق. الإصدار 1.0.295: مراجعة شاملة للمكالمات الصوتية والمرئية: رنين موحّد بلا تكرار في الخلفية والقفل، كرت اتصال أسود/ذهبي، إعادة اتصال ICE، خدمة مقدمة للمكالمة الجارية، وتأكيد خادم قبل الميكروفون. الإصدار 1.0.294: فيديو يوتيوب الطولي يتمدد لـ80% من الارتفاع مع إخفاء أيقونات ونصوص يوتيوب المشوهة وتحكم بسيط غير ممدد وحذف العنوان والقناة من شاشة السحب. الإصدار 1.0.293: إصلاحات مرحلة 1 (منع المكالمة المزوّرة، تشفير توكن الجلسة، تقييد WebViews، إزالة الموقع الدقيق، تمديد فيديو يوتيوب بملء الشاشة الطولي). الإصدار 1.0.292: إعادة الأذكار لتصميمها الأسود والذهبي كما كانت، ومشغل فيديوهات يوتيوب طبق الأصل من الموقع (تشغيل في المكان وتكبير بملء الشاشة مع الحفاظ على العرض والسحب بين الفيديوهات)، وضبط عارض الريلز، ونقل شريط التبويبات إلى الأعلى تحت الشريط العلوي مثل الموقع.
        versionCode = 425
        versionName = "1.0.325"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("boolean", "IS_APPGALLERY", appGalleryBuild.toString())
        val hmsId = (System.getenv("ALATTA_HMS_APP_ID") ?: "").trim().takeIf { it.matches(Regex("[0-9]{1,20}")) } ?: ""
        buildConfigField("String", "HMS_APP_ID", "\"$hmsId\"")
        buildConfigField("boolean", "HMS_CONFIGURED", (hmsId.isNotBlank() && file("src/main/assets/agconnect-services.json").isFile).toString())
        manifestPlaceholders["hmsAppId"] = "appid=$hmsId"
        manifestPlaceholders["distributionChannel"] = if (appGalleryBuild) "appgallery" else "direct"
    }

    // يوفّر سير عمل GitHub إعدادات Android العامة الخاصة بـFirebase.
    // تُبقي القيم الفارغة الإشعارات الخلفية متوقفة من دون تعطيل
    // البُنى المحلية أو اشتراط وجود ملف google-services.json داخل المستودع.
    buildFeatures { compose = true; buildConfig = true }
    val pushFields = mapOf(
        "PUSH_APP_ID" to "ALATTA_FCM_APP_ID",
        "PUSH_SENDER_ID" to "ALATTA_FCM_SENDER_ID",
        "PUSH_PROJECT_ID" to "ALATTA_FCM_PROJECT_ID",
        "PUSH_API_KEY" to "ALATTA_FCM_API_KEY"
    )
    defaultConfig {
        pushFields.forEach { (name, envName) ->
            val value = (System.getenv(envName) ?: "").replace("\\", "\\\\").replace("\"", "\\\"")
            buildConfigField("String", name, "\"$value\"")
        }
    }

    // يجب أن يبقى هذا داخل android {} وقبل buildTypes.
    signingConfigs {
        create("officialRelease") {
            val path = System.getenv("ALATTA_KEYSTORE_PATH")
            if (!path.isNullOrBlank()) {
                storeFile = file(path)
                storePassword = System.getenv("ALATTA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ALATTA_KEY_ALIAS")
                keyPassword = System.getenv("ALATTA_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            // احتفظ بمعماريتَي ARM للهاتف؛ ويُبقي الإصدار التجريبي x86 لاختبارات الأجهزة.
            ndk { abiFilters += setOf("arm64-v8a", "armeabi-v7a") }
            signingConfig = signingConfigs.getByName("officialRelease")
        }
    }
    sourceSets.getByName("main").assets.setSrcDirs(listOf(layout.buildDirectory.dir("generated/slimAssets").get().asFile))
    sourceSets.getByName("main").assets.srcDir(layout.buildDirectory.dir("generated/legalAssets"))
    if (appGalleryBuild) {
        sourceSets.getByName("release").manifest.srcFile("src/appgallery/AndroidManifest.xml")
        sourceSets.getByName("debug").manifest.srcFile("src/appgallery/AndroidManifest.xml")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions.unitTests.isIncludeAndroidResources = true
}
tasks.named("preBuild").configure { dependsOn(syncLegalAssets, slimMushafAssets, generateLauncherIcons) }
// الأيقونات المولّدة يجب أن تسبق دمج الموارد وتجميعها في كل variant.
tasks.matching {
    it.name.startsWith("merge") && it.name.endsWith("Resources") ||
        it.name.startsWith("process") && it.name.endsWith("Resources")
}.configureEach { dependsOn(generateLauncherIcons) }
// يحتاج Gradle 8 إلى اعتماديات صريحة لمدخلات الأصول المُنشأة.
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("Assets") }
    .configureEach { dependsOn(syncLegalAssets, slimMushafAssets) }



dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("org.robolectric:robolectric:4.14.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation(platform("androidx.compose:compose-bom:2024.12.01"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    implementation("com.batoulapps.adhan:adhan:1.2.1")
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.caverock:androidsvg:1.4")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("io.coil-kt:coil-compose:2.7.0")
    // Media3 retained for app video and authorized native stream formats.
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-datasource-okhttp:1.5.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.5.1")
    implementation("androidx.media3:media3-exoplayer-dash:1.5.1")
    implementation("androidx.media3:media3-ui:1.5.1")
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.firebase:firebase-messaging:24.1.2")
    implementation("com.google.android.gms:play-services-base:18.5.0")
    implementation("com.huawei.hms:push:6.13.0.300")
    // مكتبة WebRTC الأصلية بلغة C++ للكاميرا والصوت وعرض الوسائط؛ لا توجد صفحة مكالمات HTML.
    implementation("io.github.webrtc-sdk:android:137.7151.03")
}
