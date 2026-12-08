#!/data/data/com.termux/files/usr/bin/bash
# Bangun APK Satu Hari tanpa Gradle, langsung dari Termux.
#
# Pemakaian:  ./android/build-termux.sh [berkas-keluaran.apk]
#
# Kebutuhan: openjdk-17 (atau lebih baru), aapt2, apksigner, dx, python3, zip,
# unzip; android.jar platform 34 diunduh otomatis bila belum ada.
set -euo pipefail

ANDROID_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$ANDROID_DIR/.." && pwd)"
BUILD="$ANDROID_DIR/build"
APP_SRC="$ANDROID_DIR/app/src/main"
SDK_DIR="${ANDROID_SDK_DIR:-$HOME/build/sdk}"
JAR="${ANDROID_JAR:-$SDK_DIR/android-34/android.jar}"
VERSION_CODE="${VERSION_CODE:-3}"
VERSION_NAME="${VERSION_NAME:-1.1.0}"
OUT="${1:-$ANDROID_DIR/build/Satu-Hari-$VERSION_NAME.apk}"

log() { printf '\033[1;33m▸ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

for tool in aapt2 javac java apksigner keytool python3 zip unzip; do
  command -v "$tool" >/dev/null 2>&1 || die "Alat tidak ditemukan: $tool (jalankan: pkg install openjdk-17 aapt2 apksigner dx)"
done

if [ ! -f "$JAR" ]; then
  log "android.jar belum ada, mengunduh platform Android 34..."
  mkdir -p "$SDK_DIR"
  curl -fL -o "$SDK_DIR/platform.zip" https://dl.google.com/android/repository/platform-34-ext7_r02.zip
  unzip -oq "$SDK_DIR/platform.zip" -d "$SDK_DIR"
  rm -f "$SDK_DIR/platform.zip"
  [ -f "$JAR" ] || die "android.jar tetap tidak ditemukan di $JAR"
fi

log "Menyiapkan $VERSION_NAME ($VERSION_CODE)"
rm -rf "$BUILD"
mkdir -p "$BUILD/res" "$BUILD/classes" "$BUILD/assets/www/icons"

cp "$ROOT/index.html" "$ROOT/style.css" "$ROOT/app.js" "$ROOT/sw.js" \
   "$ROOT/manifest.webmanifest" "$BUILD/assets/www/"
cp "$ROOT"/icons/* "$BUILD/assets/www/icons/"

sed 's|<manifest |<manifest package="id.satuhari.app" |' \
  "$APP_SRC/AndroidManifest.xml" > "$BUILD/AndroidManifest.xml"

log "Kompilasi resource (aapt2)"
aapt2 compile --dir "$APP_SRC/res" -o "$BUILD/res.zip"
aapt2 link -o "$BUILD/base.apk" \
  -I "$JAR" \
  --manifest "$BUILD/AndroidManifest.xml" \
  -R "$BUILD/res.zip" \
  -A "$BUILD/assets" \
  --min-sdk-version 23 \
  --target-sdk-version 34 \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  --auto-add-overlay

log "Kompilasi Java (javac)"
find "$APP_SRC/java" -name '*.java' > "$BUILD/sources.txt"
javac -source 8 -target 8 -Xlint:-options \
  -bootclasspath "$JAR" \
  -d "$BUILD/classes" \
  @"$BUILD/sources.txt"

log "Membuat classes.dex (dx)"
dx --dex --min-sdk-version=23 --output="$BUILD/classes.dex" "$BUILD/classes"
( cd "$BUILD" && zip -q base.apk classes.dex )

log "Menyelaraskan APK"
python3 "$ANDROID_DIR/tools/zipalign.py" "$BUILD/base.apk" "$BUILD/aligned.apk"

PROPS="$ANDROID_DIR/keystore.properties"
prop() {
  [ -f "$PROPS" ] || return 0
  sed -n "s/^$1=//p" "$PROPS" | head -n 1
}

if [ ! -f "$PROPS" ]; then
  if [ -f "$ANDROID_DIR/release.keystore" ]; then
    die "android/release.keystore ada tanpa keystore.properties. Hapus/amankan kunci lama dulu, lalu jalankan ulang untuk membuat kunci baru."
  fi
  log "Membuat keystore rilis baru (kunci tidak disimpan di repo)"
  STORE_PASS="$(python3 -c 'import secrets,string; print("".join(secrets.choice(string.ascii_letters+string.digits) for _ in range(32)))')"
  keytool -genkeypair -v \
    -keystore "$ANDROID_DIR/release.keystore" \
    -alias satuhari \
    -storepass "$STORE_PASS" -keypass "$STORE_PASS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Satu Hari, OU=Aplikasi Jurnal, O=Satu Hari, L=Jakarta, C=ID" >/dev/null 2>&1
  {
    printf 'storeFile=release.keystore\n'
    printf 'storePassword=%s\n' "$STORE_PASS"
    printf 'keyAlias=satuhari\n'
    printf 'keyPassword=%s\n' "$STORE_PASS"
  } > "$PROPS"
  chmod 600 "$PROPS" "$ANDROID_DIR/release.keystore"
  unset STORE_PASS
fi

STORE_FILE="$(prop storeFile)"
STORE_FILE="${STORE_FILE:-release.keystore}"
case "$STORE_FILE" in
  /*) KEYSTORE="$STORE_FILE" ;;
  *) KEYSTORE="$ANDROID_DIR/$STORE_FILE" ;;
esac
[ -f "$KEYSTORE" ] || die "Keystore tidak ditemukan: $KEYSTORE"
KEY_ALIAS="$(prop keyAlias)"
KEY_ALIAS="${KEY_ALIAS:-satuhari}"
STORE_PASS="$(prop storePassword)"
KEY_PASS="$(prop keyPassword)"
[ -n "$STORE_PASS" ] || die "storePassword kosong di $PROPS"
[ -n "$KEY_PASS" ] || KEY_PASS="$STORE_PASS"

log "Menandatangani APK"
mkdir -p "$(dirname "$OUT")"
SATUHARI_STORE_PASS="$STORE_PASS" SATUHARI_KEY_PASS="$KEY_PASS" \
apksigner sign \
  --ks "$KEYSTORE" \
  --ks-pass env:SATUHARI_STORE_PASS \
  --key-pass env:SATUHARI_KEY_PASS \
  --ks-key-alias "$KEY_ALIAS" \
  --min-sdk-version 23 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT" \
  "$BUILD/aligned.apk"
unset STORE_PASS KEY_PASS

apksigner verify --print-certs "$OUT" | sed -n '1,4p'
rm -f "$BUILD/base.apk" "$BUILD/aligned.apk"
log "Selesai: $OUT ($(du -h "$OUT" | cut -f1))"
