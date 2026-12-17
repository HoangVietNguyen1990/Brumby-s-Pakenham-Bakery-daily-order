const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const javaDstDir = path.join(root, 'android', 'app', 'src', 'main', 'java', 'au', 'com', 'brumbys', 'pakenham', 'orders');
fs.mkdirSync(javaDstDir, { recursive: true });

// 1. Copy native Java alarm, BLE printer, file export & MainActivity files
const javaFiles = [
  'MainActivity.java',
  'OrderAlarmPlugin.java',
  'NiimbotBlePlugin.java',
  'NativeFileExportPlugin.java',
  'AlarmReceiver.java',
  'AlarmRingerService.java',
];

for (const f of javaFiles) {
  const src = path.join(root, 'android-native', f);
  const dst = path.join(javaDstDir, f);
  fs.copyFileSync(src, dst);
  console.log(`Injected ${f}`);
}

// 2. Patch AndroidManifest.xml with exact alarm, lock-screen wake, foreground service, and Bluetooth permissions
const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');

const permissions = [
  '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
  '<uses-permission android:name="android.permission.USE_EXACT_ALARM" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-permission android:name="android.permission.VIBRATE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />',
  '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
  '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />',
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" android:maxSdkVersion="30" />',
];

for (const perm of permissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace('<application', `${perm}\n    <application`);
  }
}

// Allow MainActivity to show over lock screen & turn screen on
if (!manifest.includes('android:showWhenLocked="true"')) {
  manifest = manifest.replace(
    'android:name=".MainActivity"',
    'android:name=".MainActivity"\n            android:showWhenLocked="true"\n            android:turnScreenOn="true"'
  );
}

// Register AlarmReceiver and AlarmRingerService inside <application>
const componentsXml = `
        <receiver
            android:name=".AlarmReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
            </intent-filter>
        </receiver>

        <service
            android:name=".AlarmRingerService"
            android:exported="false"
            android:foregroundServiceType="mediaPlayback" />
`;

if (!manifest.includes('android:name=".AlarmRingerService"')) {
  manifest = manifest.replace('</application>', `${componentsXml}    </application>`);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('Patched AndroidManifest.xml successfully.');

// 3. Replace default Capacitor Android launcher icons with custom Brumby's Orders 3D logo
const resDir = path.join(root, 'android', 'app', 'src', 'main', 'res');
const srcAndroidIcons = path.join(root, 'icons', 'android');
if (fs.existsSync(srcAndroidIcons)) {
  for (const d of ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi']) {
    const sDir = path.join(srcAndroidIcons, d);
    const dDir = path.join(resDir, d);
    if (!fs.existsSync(sDir)) continue;
    fs.mkdirSync(dDir, { recursive: true });
    for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      const sp = path.join(sDir, f);
      if (fs.existsSync(sp)) {
        fs.copyFileSync(sp, path.join(dDir, f));
      }
    }
  }
  // Set adaptive icon background color to matching deep heritage forest green (#163D2B)
  const bgColorPath = path.join(resDir, 'values', 'ic_launcher_background.xml');
  fs.mkdirSync(path.join(resDir, 'values'), { recursive: true });
  fs.writeFileSync(
    bgColorPath,
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#163D2B</color>\n</resources>\n',
    'utf8'
  );
  console.log('Replaced Android launcher icons with Brumby\'s Orders 3D logo.');
}

// 4. Patch android/app/build.gradle for Versioned Releases, Release Keystore Signing & Parallel Beta App
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const baseVersion = pkg.version || '1.0.0';
const isBeta = String(process.env.BUILD_CHANNEL || '').toLowerCase() === 'beta';
const [maj = 1, min = 0, pat = 0] = baseVersion.split('.').map(n => parseInt(n, 10) || 0);
const computedCode = maj * 10000 + min * 100 + pat;
const versionCode = parseInt(process.env.ANDROID_VERSION_CODE || '', 10) || computedCode;
const versionName = isBeta ? `${baseVersion}-beta` : baseVersion;

const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, 'utf8');

  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`);

  if (isBeta) {
    gradle = gradle.replace(
      /applicationId\s+"([^"]+)"/,
      (m, id) => `applicationId "${id.endsWith('.beta') ? id : id + '.beta'}"`
    );
    const stringsPath = path.join(resDir, 'values', 'strings.xml');
    if (fs.existsSync(stringsPath)) {
      let stringsXml = fs.readFileSync(stringsPath, 'utf8');
      stringsXml = stringsXml.replace(
        /<string name="app_name">([^<]+)<\/string>/,
        '<string name="app_name">$1 BETA</string>'
      );
      stringsXml = stringsXml.replace(
        /<string name="title_activity_main">([^<]+)<\/string>/,
        '<string name="title_activity_main">$1 BETA</string>'
      );
      fs.writeFileSync(stringsPath, stringsXml, 'utf8');
    }
  }

  // Inject signingConfigs.release reading from environment variables (GitHub Secrets)
  if (!gradle.includes('signingConfigs {')) {
    // Patch buildTypes.release FIRST so we never match signingConfigs.release
    gradle = gradle.replace(
      /buildTypes\s*\{\s*release\s*\{/,
      `buildTypes {\n        release {\n            if (System.getenv("ANDROID_KEYSTORE_PATH")) {\n                signingConfig signingConfigs.release\n            }`
    );
    const signingBlock = `signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath != null && !ksPath.isEmpty()) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {`;
    gradle = gradle.replace(/buildTypes\s*\{/, signingBlock);
  }

  fs.writeFileSync(gradlePath, gradle, 'utf8');
  console.log(`Configured build.gradle: versionName=${versionName}, versionCode=${versionCode}, beta=${isBeta}`);
}
