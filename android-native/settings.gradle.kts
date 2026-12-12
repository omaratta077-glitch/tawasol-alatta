pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS); repositories { google(); mavenCentral(); maven { url = uri("https://developer.huawei.com/repo/") } } }
rootProject.name = "AlAttaNative"
include(":app")

// سطح أخطاء التجميع كتعليقات GitHub حتى تظهر دون فتح سجل البناء الكامل.
gradle.buildFinished {
    val failure = this.failure
    if (failure != null) {
        var cause: Throwable? = failure
        var shown = 0
        while (cause != null && shown < 12) {
            val message = cause.message?.replace("%", "%25")?.replace("\r", "%0D")?.replace("\n", "%0A")
            if (!message.isNullOrBlank()) {
                println("::error title=Gradle build failure::$message")
                shown++
            }
            cause = cause.cause
        }
    }
}

// التقاط رسائل مترجم Kotlin من مخرجات Gradle وتحويلها لتعليقات GitHub.
try {
    val loggingManager = (gradle as org.gradle.api.internal.GradleInternal).services.get(org.gradle.internal.logging.LoggingManagerInternal::class.java)
    loggingManager.addOutputEventListener(org.gradle.internal.logging.events.OutputEventListener { event ->
        val text = (event as? org.gradle.internal.logging.events.LogEvent)?.message ?: return@OutputEventListener
        if (text.contains(".kt:") || text.startsWith("e: ")) {
            val clean = text.trim().replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
            if (clean.isNotBlank()) println("::error title=Kotlin compile::$clean")
        }
    })
} catch (ignored: Throwable) {
    // واجهة داخلية اختيارية للتشخيص فقط؛ فشلها لا يوقف البناء.
}
