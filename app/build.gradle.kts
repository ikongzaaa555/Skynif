
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.zaori7.skyrimnifstudio"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.zaori7.skyrimnifstudio"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }
}
