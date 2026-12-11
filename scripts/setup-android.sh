#!/usr/bin/env bash
# Gera o projeto Android (Capacitor) e aplica os ajustes para Android TV / Google TV.
# Rode uma vez:  bash scripts/setup-android.sh   (ou: npm run android:add)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> Instalando dependências (npm)…"
npm install

echo "==> Criando/sincronizando o projeto Android…"
[ -d android ] || npx cap add android
npx cap sync android

PKG_DIR="android/app/src/main/java/br/jullyn/player"
mkdir -p "$PKG_DIR"

echo "==> Aplicando código nativo (CORS, player externo, servidor do QR Code)…"
cp android-overrides/MainActivity.java            "$PKG_DIR/MainActivity.java"
cp android-overrides/CorsBridgeWebViewClient.java "$PKG_DIR/CorsBridgeWebViewClient.java"
cp android-overrides/ExternalPlayerPlugin.java    "$PKG_DIR/ExternalPlayerPlugin.java"
cp android-overrides/PhoneBridgePlugin.java       "$PKG_DIR/PhoneBridgePlugin.java"

echo "==> Aplicando manifest (Leanback / Android TV) e banner…"
cp android-overrides/AndroidManifest.xml android/app/src/main/AndroidManifest.xml
mkdir -p android/app/src/main/res/drawable-xhdpi
cp android-overrides/res/drawable-xhdpi/banner.png android/app/src/main/res/drawable-xhdpi/banner.png

echo
echo "Pronto! Próximos passos:"
echo "  npm run open          # abre no Android Studio (Run ▶ ou Build > Build APK)"
echo "  npm run build:debug   # ou gera o APK de debug via Gradle:"
echo "                        #   android/app/build/outputs/apk/debug/app-debug.apk"
