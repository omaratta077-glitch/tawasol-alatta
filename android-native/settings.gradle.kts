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
