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

android {
    namespace = "com.alatta.nativeapp"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.alatta.nativeapp"
        minSdk = 26
        targetSdk = 36
        // الإصدار 1.0.302: فيديو يوتيوب الطولي 60% من الارتفاع وحذف الأزرار فوق الفيديو بطلب عمر، مع بقاء بوستر الإيقاف والتحكم السفلي. الإصدار 1.0.301: الشعار الأزرق/الأبيض المربع في التطبيق والموقع معًا بطلب عمر (لا الشعار الذهبي)، والاسم AL-ATTA بالإنجليزي فقط. الإصدار 1.0.300: تصحيح الهوية إلى AL-ATTA بالإنجليزي فقط وتوحيد الشعار وألوان الدخول بين التطبيق والموقع. الإصدار 1.0.299: بوستر إيقاف يخفي أيقونات ونصوص يوتيوب الداخلية الضخمة الممددة في شاشة السحب مع زر تشغيل مركزي صغير، وتصغير الأزرار العلوية والتحكم السفلي. الإصدار 1.0.298: استطلاعات رأي حقيقية بالتصويت، تثبيت منشور في البروفايل، كتم مستخدم، حفظ مسودة منشور تلقائيًا، ونسخ/مشاركة رابط المنشور خارجيًا. الإصدار 1.0.297: توحيد الاسم والأيقونات مع الموقع وسطح المكتب (اسم عربي وAL-ATTA، شعار وأيقونات هيدر الموقع؛ صُحح في 1.0.300). الإصدار 1.0.296: فيديو يوتيوب الطولي يتمدد لـ70% من الارتفاع، مع زر تدوير ظاهر للعرض وزر مشاركة صغير وتصغير زر الإغلاق. الإصدار 1.0.295: مراجعة شاملة للمكالمات الصوتية والمرئية: رنين موحّد بلا تكرار في الخلفية والقفل، كرت اتصال أسود/ذهبي، إعادة اتصال ICE، خدمة مقدمة للمكالمة الجارية، وتأكيد خادم قبل الميكروفون. الإصدار 1.0.294: فيديو يوتيوب الطولي يتمدد لـ80% من الارتفاع مع إخفاء أيقونات ونصوص يوتيوب المشوهة وتحكم بسيط غير ممدد وحذف العنوان والقناة من شاشة السحب. الإصدار 1.0.293: إصلاحات مرحلة 1 (منع المكالمة المزوّرة، تشفير توكن الجلسة، تقييد WebViews، إزالة الموقع الدقيق، تمديد فيديو يوتيوب بملء الشاشة الطولي). الإصدار 1.0.292: إعادة الأذكار لتصميمها الأسود والذهبي كما كانت، ومشغل فيديوهات يوتيوب طبق الأصل من الموقع (تشغيل في المكان وتكبير بملء الشاشة مع الحفاظ على العرض والسحب بين الفيديوهات)، وضبط عارض الريلز، ونقل شريط التبويبات إلى الأعلى تحت الشريط العلوي مثل الموقع.
        versionCode = 402
        versionName = "1.0.302"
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
tasks.named("preBuild").configure { dependsOn(syncLegalAssets, slimMushafAssets) }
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
