plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.tickip.talaria"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.tickip.talaria"
        minSdk = 26
        // 34: keeps the classic (non edge-to-edge) window so the keyboard resizes the page.
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    signingConfigs {
        // A fixed key so every CI build can be installed over the previous one.
        // It is a convenience key for a sideloaded personal app, not a secret.
        create("shell") {
            storeFile = file("../keystore/talaria-shell.jks")
            storePassword = "talaria-shell"
            keyAlias = "talaria"
            keyPassword = "talaria-shell"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("shell")
        }
        debug {
            signingConfig = signingConfigs.getByName("shell")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}
