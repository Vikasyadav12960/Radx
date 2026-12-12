# RADX Android direct notices

This milestone exchanges short notices between two nearby Android phones during a foreground session. Each person compares the four pairing digits before accepting. Received notices stay in the current screen. Durable delivery, QR identities, signed notices and sealed replies are later milestones.

## Build

The Android workflow installs the packages in the lockfile, syncs the Capacitor assets, runs the protocol and interface tests, builds the debug APK, and runs Kotlin unit tests and lint. The artifact name includes the commit SHA. The project uses Java 21, Android SDK 36 and the checked-in Gradle wrapper.

### Build locally

You need JDK 21 and Android SDK platform 36 with build-tools 36.0.0. Open `app/android` in Android Studio, or from a shell:

```sh
cd app
npx cap sync android        # run after any change under app/www
cd android
./gradlew assembleDebug testDebugUnitTest lintDebug
```

The APK lands in `android/app/build/outputs/apk/debug/app-debug.apk`. Gradle finds the SDK through `android/local.properties` (`sdk.dir=...`), which Android Studio writes on first sync; the file is gitignored. `app/www` is the source of truth for the screen, so edit there rather than under `app/android/app/src/main/assets/public`.

## Verify on two phones

1. Install the same debug APK on two phones with Google Play services. Record the commit, phone models and Android versions.
2. Turn mobile data off and disconnect both phones from internet access points. Leave the Wi-Fi and Bluetooth radios on.
3. Choose **Share nearby** on A and **Find a phone** on B. Grant the nearby permissions requested on each screen.
4. Compare the four digits on both phones. Select **Codes match** only if the two values agree.
5. Send a distinctive notice on A. Check the exact text under **Notices** on B. A submission message on A confirms only that the transfer was requested.
6. Repeat after rejecting pairing, denying a permission, and disconnecting during a transfer. Record each observed result and whether a retry succeeds.

## Bridge

The screen uses the injected Capacitor.Plugins.Nearby object. Its methods are startAdvertising(), startDiscovery(), send({text}) and stop(). Its event listener receives a kind and message. The direct protocol accepts nonblank, well-formed UTF-8 notices up to 1,200 bytes. The signed protocol reference model in qa is tested separately.
