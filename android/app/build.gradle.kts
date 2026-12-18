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
        // The one place the version lives; the app reads it from BuildConfig, and CI
        // publishes it as version.json next to the APK for the in-app update check.
        versionCode = 6
        versionName = "0.6.0"
    }

    buildFeatures {
        buildConfig = true
    }

    // Release signing comes from the environment (GitHub secrets in CI) and is
    // never stored in the repository. Without it, builds use the Android debug key.
    val keystorePath = System.getenv("TALARIA_KEYSTORE")
    val keystorePassword = System.getenv("TALARIA_KEYSTORE_PASSWORD")
    val hasReleaseKey = !keystorePath.isNullOrEmpty() && !keystorePassword.isNullOrEmpty()

    signingConfigs {
        if (hasReleaseKey) {
            create("shell") {
                storeFile = file(keystorePath!!)
                storePassword = keystorePassword
                keyAlias = "talaria"
                keyPassword = keystorePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (hasReleaseKey) signingConfigs.getByName("shell") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // FileProvider, for handing a downloaded update to Android's installer.
    implementation("androidx.core:core:1.1.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
