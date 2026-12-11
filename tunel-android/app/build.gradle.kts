import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// A chave de assinatura fica fora do repositorio.
val assinatura = Properties().apply {
    System.getenv("TUNEL_ASSINATURA")?.let { caminho -> file(caminho).inputStream().use { load(it) } }
}

android {
    namespace = "br.contabil.tunel"
    compileSdk = 34
    defaultConfig {
        applicationId = "br.contabil.tunel"
        minSdk = 29
        targetSdk = 29 // o aparelho e Android 10 e o app nao passa por loja
        versionCode = 1
        versionName = "1.0.0"
    }
    signingConfigs {
        if (assinatura.isNotEmpty()) create("release") {
            storeFile = file(assinatura.getProperty("arquivo"))
            storePassword = assinatura.getProperty("senha")
            keyAlias = "tunel"
            keyPassword = assinatura.getProperty("senha")
        }
    }
    buildTypes {
        release { signingConfig = signingConfigs.findByName("release") }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { disable += "ExpiredTargetSdkVersion" }
}

dependencies {
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("com.google.firebase:firebase-firestore")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
