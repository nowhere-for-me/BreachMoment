plugins {
    id("com.android.application")
}

// Optional public verification inputs. Restrict the strings before embedding them in Java.
val contentRepo = providers.gradleProperty("contentRepo").orNull.orEmpty()
    .takeIf { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}")) }
    .orEmpty()
val contentPublicKey = providers.gradleProperty("contentPublicKey").orNull.orEmpty()
    .takeIf { it.length <= 8192 && it.matches(Regex("[A-Za-z0-9+/]*={0,2}")) }
    .orEmpty()

android {
    namespace = "com.breachmoment.game"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.breachmoment.game"
        minSdk = 24
        targetSdk = 35
        versionCode = 53
        versionName = "3.15.1"
        buildConfigField("String", "CONTENT_REPO", "\"$contentRepo\"")
        buildConfigField("String", "CONTENT_PUBLIC_KEY", "\"$contentPublicKey\"")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        create("handoff") {
            storeFile = rootProject.file(".signing/debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("handoff")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// 构建前把源文件合并压缩为 app.min.js
// 设成 preBuild 依赖，避免改了源码却忘记重新打包、APK 里跑旧代码
// 必须与 tools/build.mjs 的 ORDER 一致（log.js 只给测试用，不进包）
val webSourceNames = listOf(
    "audio", "missions", "tactics", "generator", "characters", "quips",
    "engine", "run", "preparation", "content-update", "archive", "tacview", "aar", "tour", "app"
)
val webSources = webSourceNames.map { layout.projectDirectory.file("src/js/$it.js") }
val webBundle = layout.projectDirectory.file("src/main/assets/js/app.min.js")

val buildWeb by tasks.registering(Exec::class) {
    group = "build"
    description = "合并压缩 Web 资源为单文件"
    workingDir = rootProject.projectDir
    commandLine("node", "tools/dev.mjs", "build")
    inputs.files(webSources)
    inputs.files(rootProject.layout.projectDirectory.file("tools/build.mjs"))
    inputs.files(rootProject.layout.projectDirectory.file("tools/dev.mjs"))
    inputs.files(rootProject.layout.projectDirectory.file("package.json"))
    inputs.files(rootProject.layout.projectDirectory.file("package-lock.json"))
    outputs.file(webBundle)
}

tasks.named("preBuild") {
    dependsOn(buildWeb)
}
