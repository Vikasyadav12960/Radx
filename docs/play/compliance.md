# RADX — Google Play compliance brief

**Prepared for:** zeroooo
**Date:** 11 December 2026
**Scope:** shipping RADX (offline campus notices, Nearby Connections, no server, no account) on Google Play.
**Sources checked:** 11 December 2026. Links at the end.

**Status labels used below**

- Plain text = confirmed against a Google page or a file in this repo (source cited).
- **UNVERIFIED** = I could not confirm it in Google's current documentation. Treat as a question to resolve, not a fact.

---

## Bottom line

- The build already meets the hard gate: `targetSdk 36`. That is what Play requires for new apps from 31 Aug 2026. No change needed.
- The manifest is the weak point, not the policy. It currently declares `INTERNET` and nothing else — no Bluetooth, no Wi-Fi, no Play Services. Every permission Play will scrutinise is still absent.
- A privacy policy URL is **mandatory**, even for an app that collects nothing. This is not optional and not waivable.
- The expensive part is not money (US$25, once) and not code. It is calendar time: identity verification, a possible 14-day closed test, and review queues you cannot compress.
- The realistic review risk is not malware policy. It is a reviewer opening the app, seeing an empty feed, having one phone, and treating it as non-functional.

---

## 0. Current state of this repo

Checked before writing, so the advice below is about this app and not a generic one.

| Fact | Where | Consequence |
|---|---|---|
| Capacitor hybrid app (WebView UI, `com.radx.app`) | `app/android/app/build.gradle:7`, `app/android/settings.gradle` | Reviewer sees a web shell. Play allows this, but "it's just a wrapper" is a minimum-functionality argument you must be able to rebut. The native P2P feature is the rebuttal. |
| `minSdk 24`, `compileSdk 36`, `targetSdk 36` | `app/android/variables.gradle:2-4` | Already compliant with the 2026 target requirement. Good. |
| `versionCode 1` | `app/android/app/build.gradle:10` | Must increase with every upload. Never reuse a versionCode. |
| Manifest declares only `INTERNET` | `app/android/.../AndroidManifest.xml:40` | Bluetooth/Wi-Fi permissions are not there yet. The P2P feature is a JS plugin stub (`app/www/index.html:107`) with no `play-services-nearby` dependency. Submit only after the native side exists and is declared. |
| `android:allowBackup="true"` | `AndroidManifest.xml:5` | App data, including SQLite, can be copied to the user's Google Drive backup. That contradicts "nothing leaves the device" unless excluded. See §4.2. |
| `FileProvider` present, `exported="false"` | `AndroidManifest.xml:27-35` | Fine. No action. |
| No `INTERNET` usage, but permission declared | `AndroidManifest.xml:40` | Once Play Services is added, the merged manifest will contain `INTERNET` anyway. Never claim "no internet permission" in the listing. See §5.3. |

---

## 1. Account and cost

### 1.1 What it costs

- **US$25, one time, non-refundable.** Charged at registration. Local taxes may be added depending on country.
- No annual fee. No per-app fee.
- Free app with no in-app purchases means no payments profile beyond the registration charge, and no 15/30% revenue share applies.
- Real cost is time and one physical Android phone you own.

### 1.2 Individual vs organisation

| | Personal (individual) | Organisation |
|---|---|---|
| Registration fee | US$25 | US$25 |
| Identity documents | Government ID + selfie, name must match | Same, plus organisation documents |
| D-U-N-S number | Not required | **Required** (free from Dun & Bradstreet) |
| Verified website | Not required | Required |
| Shown publicly | Legal name, country, developer email; full address if you monetise | Legal name, legal address, email, phone, D-U-N-S |
| 12 testers / 14 days before production | **Yes**, for accounts created after 13 Nov 2023 | Not part of that requirement (Play's article is scoped to personal accounts) |

**Recommendation for a diploma project: personal account.** The organisation route adds a D-U-N-S application, a domain, and a public legal address, for no benefit to a student project. If the college wants to own the app later, an app can be transferred to an organisation account afterwards, but the account itself cannot be merged into one.

Two consequences of a personal account worth knowing before you click:

- Your **legal name and country are public** on the store listing.
- The 12-tester / 14-day gate applies to you (see §6).

### 1.3 Timelines you can plan against

No figure here is a guarantee. Google publishes no SLA for any of them.

| Step | Realistic | Notes |
|---|---|---|
| Create account, pay fee | Same day | Card in the account owner's name. Prepaid/virtual cards often fail. |
| Identity verification | Hours to ~3 business days | Can bounce back for a blurry ID or a name mismatch. Budget a retry. Exact SLA **UNVERIFIED**. |
| Device verification (Play Console mobile app) | Under a minute | Needs a non-rooted physical device, Android 10+. Owner only. |
| D-U-N-S (organisation route only) | Days to ~30 days | Usually the longest pole if you take that path. **UNVERIFIED** current turnaround. |
| First upload → internal testing live | Hours to ~2 days | Lighter review than production. |
| Closed test | **14 days minimum**, hard floor | 12 testers continuously opted in. Cannot be shortened. |
| Production access decision | ~1–7 days after applying | **UNVERIFIED**; new accounts and sensitive permissions can take longer. |
| First production review | ~1–7 days | **UNVERIFIED**. |
| **Total, personal account, from zero** | **~3 weeks minimum** | Only if verification goes clean and you have 12 testers on day one. |
| **Total, organisation route from zero** | **6–10 weeks** | Dominated by D-U-N-S plus the 14-day test. |

Practical shortcut: **internal testing is enough for a viva.** It has a 100-tester cap, no 14-day gate, and no production access application. You only need the full gate if the app must be publicly listed.

### 1.4 What only the account owner can do

The owner is the Google account that created the developer account. Team members can be invited with limited permissions, but these cannot be delegated:

- Pay the US$25 and accept the Developer Distribution Agreement.
- Submit government ID and complete identity verification.
- Complete device verification (must sign in on the physical phone as owner).
- Enable 2-step verification, which is mandatory.
- Request production access and answer the closed-test questionnaire.
- Add or remove users, change account type, transfer the app.
- Respond to policy strikes, rejections, and appeals.
- Reset the upload key if it is lost.
- Register the package name with Android developer verification, if you ever distribute outside Play.

If a supervisor or teammate is expected to "handle the Play side", they cannot. Plan around the owner's availability, especially during the 14-day window and any review back-and-forth.

---

## 2. Build requirements

### 2.1 App bundle

- Upload **`.aab`, not `.apk`**. Play generates per-device APKs. New apps have required AAB since Aug 2021 and this has not changed.
- The bundle must carry `targetSdk 36` in the artifact itself, not just in the Gradle file. A build with an override will be rejected at upload.
- `versionCode` must strictly increase per upload. The current value is `1`; the first internal test will consume it.
- `applicationId` is permanent once published. `com.radx.app` is fine for a student project; if the college has a domain and might take ownership, decide that **before** the first production upload. It cannot be changed afterwards.

### 2.2 Signing

- **Play App Signing is mandatory for new apps.** You generate an *upload key*; Google holds the *app signing key*. You never see the key that actually signs what users install.
- Upload key: RSA 2048-bit or stronger, in a `.jks`/`.keystore`. Sign the AAB with it before upload.
- If the upload key is lost or compromised, Google can reset it after verification. Damaging, recoverable.
- If the upload key **leaks**, someone can upload builds to your app until you reset it. Treat it as a credential, not a build artifact.

### 2.3 API levels

| Setting | Required / recommended | Why |
|---|---|---|
| `targetSdk` | **36** | New apps and updates must target Android 16 (API 36) from 31 Aug 2026. Extension to 1 Nov 2026 exists, but applies to existing apps, not new submissions. You are already on 36. |
| `compileSdk` | 36 | Must be ≥ target. Already 36. |
| `minSdk` | 24 currently; keep it | Runtime permissions start at 23, so 24 avoids a legacy permission branch. Keystore AES-GCM works from 23. StrongBox needs 28; user-auth-bound keys need 30. Nearby Connections itself supports lower, but there is no reason to go below 24. |

Consequences of `minSdk 24` you should accept deliberately:

- Android 7–11 devices (API 24–30) need `ACCESS_FINE_LOCATION` for Wi-Fi Direct discovery. That is the "legacy path" in §3, not an accident.
- Android 12/12L (31–32) need it too for the Wi-Fi Direct medium, per Google's Nearby Connections manifest. From 33 it is replaced by `NEARBY_WIFI_DEVICES`.
- If you drop the Wi-Fi medium and use Bluetooth/BLE only, no location permission is needed on any version. That is a real design lever, at the cost of throughput on large payloads.

### 2.4 Play Services dependency

Nearby Connections is part of Google Play Services (`play-services-nearby`). Consequences:

- The app does not run on devices without Play Services. State that honestly, in the listing and in the app.
- Declaring it lets Play filter incompatible devices instead of installing a broken app:
  ```xml
  <uses-library android:name="com.google.android.gms" android:required="true" />
  ```
  inside `<application>`. Optional, but it converts a support problem into an install-time filter.
- Google Play Services merges `INTERNET` into your final manifest. You cannot truthfully advertise "no internet permission". Describe the app as "no server, no account, notices travel only between nearby phones".
- Do not put "requires Google Play Services" only in the long description. Put it in the first paragraph and in the first-run screen.

### 2.5 Keys and secrets

There is no API key or server credential in this design. The secrets that do exist:

- Upload keystore file and its passwords. Must not be in the repo or in `build.gradle`. Use `local.properties` or environment variables, and keep an offline backup plus a password-manager copy.
- Device private keys live in the Android Keystore and are non-exportable by design. They must never be copied into SQLite, logs, or a debug dump.
- Do not add a `google-services.json` "just in case". It is not needed for Nearby Connections and it puts a project identifier in the repo for no reason.

`.gitignore` already lists keystore files (`app/android/.gitignore:55`). Confirm with `git log --all -- '*.jks' '*.keystore'` before the repo is shared or submitted.

---

## 3. Permissions Play will scrutinise

All of these are permissions Play reviews at the app level. None is a "just add it" permission: the reviewer sees the merged manifest and the store listing side by side.

### 3.1 The manifest block

This is Google's own Nearby Connections block, which is the correct baseline:

```xml
<!-- Install-time, pre-Android 12 Bluetooth -->
<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />

<!-- Wi-Fi state, needed by the Wi-Fi medium on older versions -->
<uses-permission android:name="android.permission.ACCESS_WIFI_STATE" android:maxSdkVersion="32" />
<uses-permission android:name="android.permission.CHANGE_WIFI_STATE" android:maxSdkVersion="32" />

<!-- Legacy location path, capped so it never applies on Android 12+ Wi-Fi-free paths -->
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" android:maxSdkVersion="32" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION"
                 android:minSdkVersion="29" android:maxSdkVersion="32" />

<!-- Android 12+ Nearby devices -->
<uses-permission android:name="android.permission.BLUETOOTH_SCAN"
                 android:usesPermissionFlags="neverForLocation" />
<uses-permission android:name="android.permission.BLUETOOTH_ADVERTISE" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />

<!-- Android 13+ Wi-Fi -->
<uses-permission android:name="android.permission.NEARBY_WIFI_DEVICES"
                 android:usesPermissionFlags="neverForLocation" />
```

If you restrict the strategy to Bluetooth/BLE only, the two location lines can go entirely. That is the cleanest possible store listing: no location permission on any device.

### 3.2 Permission-by-permission

| Permission | Applies to | Runtime request? | Play declaration form? | What it is for in RADX |
|---|---|---|---|---|
| `BLUETOOTH_SCAN` | Android 12+ (API 31+) | Yes, "Nearby devices" group | No | Students discovering the organiser. |
| `BLUETOOTH_ADVERTISE` | Android 12+ (API 31+) | Yes, same group | No | Organiser advertising the notice. |
| `BLUETOOTH_CONNECT` | Android 12+ (API 31+) | Yes, same group | No | Connecting to the peer after discovery. |
| `NEARBY_WIFI_DEVICES` | Android 13+ (API 33+) | Yes, "Nearby devices" group | No | Wi-Fi medium for larger payloads. |
| `ACCESS_FINE_LOCATION` | API 29–32 only, capped | Yes, on those versions | No form, but location is sensitive and reviewers ask | Legacy Wi-Fi Direct discovery. |
| `ACCESS_COARSE_LOCATION` | ≤ API 32, capped | Yes | No | Same path. |
| `BLUETOOTH`, `BLUETOOTH_ADMIN` | ≤ API 30 | No, install-time | No | Legacy Bluetooth. |
| `ACCESS_WIFI_STATE`, `CHANGE_WIFI_STATE` | ≤ API 32 | No, install-time | No | Wi-Fi medium. |
| `INTERNET` | All | No | No | Currently declared but unused by RADX; Play Services will add it anyway. |
| `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_CONNECTED_DEVICE` | Android 14+ (API 34+) | No, but **Play Console declaration required** | **Yes**, foreground service declaration | Only if the organiser can broadcast with the app in the background. |

Notes that matter more than the table:

- **Request in context.** Ask for `BLUETOOTH_ADVERTISE` when the user taps "broadcast", and `BLUETOOTH_SCAN` when they open "find notices". Play's policy explicitly requires incremental requests. Asking for all three at first launch is a common, avoidable rejection.
- **No permissions declaration form** is required for the Bluetooth or nearby-Wi-Fi permissions. They are dangerous/runtime, not on Google's restricted list. The form exists for SMS, Call Log, All files, `QUERY_ALL_PACKAGES`, background location, and accessibility.
- **Location on 31–32 is the awkward one.** You assert `neverForLocation` on `BLUETOOTH_SCAN` while still requesting fine location for Wi-Fi Direct on the same OS versions. That is technically correct and matches Google's own sample, but it looks inconsistent to a reviewer. Two honest options: (a) keep it and explain in the reviewer notes, or (b) drop the Wi-Fi medium and the location lines. Option (b) buys a cleaner listing.

### 3.3 `neverForLocation` — what it does and does not waive

**Does:**

- On Android 12+, tells the OS that Bluetooth scan results will not be used to infer physical location. `BLUETOOTH_SCAN` then does not imply location access, and the app can scan without a location permission.
- Causes the system to filter out BLE beacon formats usable for location (iBeacon, Eddystone) from scan results. That is a real functional consequence: you will not see those advertisements.
- On Android 13+, the same flag on `NEARBY_WIFI_DEVICES` removes the implied location requirement for Wi-Fi APIs. Without it, 33+ would still need location.

**Does not:**

- Waive the runtime prompt. Users still see "Nearby devices" and can still deny it.
- Waive anything on Android 11 or lower. Below 31 it is ignored; the legacy location permission is what gates discovery.
- Cover the Wi-Fi Direct path on 31–32, which still requires fine location despite the flag being present on the Bluetooth permission.
- Excuse you if the app actually infers location from scan results. It is an assertion in the manifest, and Play treats a false assertion as misrepresentation, not as a configuration detail.
- Mean "no location permission in the manifest". Reviewers read the merged manifest, and the capped `ACCESS_FINE_LOCATION` line is still visible there.

### 3.4 Foreground service

If the organiser's phone must keep advertising while the screen is off or the app is backgrounded:

- Android 14+ requires a `foregroundServiceType`. The correct one is `connectedDevice`, with `FOREGROUND_SERVICE_CONNECTED_DEVICE`.
- Play Console then requires a **foreground service declaration** in App content, for apps targeting 34+. You are on 36, so this applies.
- Background start restrictions mean the service must be started from a visible app, not from a boot receiver or a timer.
- Whether Android 15/16 time limits apply to `connectedDevice` for long sessions is **UNVERIFIED**.

Simplest compliant design, and the one I would ship: broadcasting is a foreground action. The organiser holds the screen open for the 30 seconds it takes, with a progress state, and the app shows "keep this screen open". No foreground service, no declaration, no timeout question, no background-abuse review risk.

---

## 4. Declarations

All of these live under **App content** in Play Console and block release until complete.

### 4.1 Privacy policy — mandatory, no exemption

Google's policy is explicit: *"Apps that do not access any personal and sensitive user data must still submit a privacy policy."* A no-server app is not exempt.

Requirements:

- A publicly reachable `https://` URL, valid certificate, no login, no geofencing, not a PDF, not an editable document.
- Linked in Play Console **and** reachable inside the app.
- Must name the app/developer and give a privacy contact.
- Must describe: what the app accesses (nearby devices, local storage), what is transmitted to other devices, that there is no server/account/analytics, retention, how to delete data, children, changes, effective date.
- Must mention that the app relies on Google Play Services, governed by Google's privacy policy.

Free hosting is fine: GitHub Pages, Cloudflare Pages, or a college page. A Notion or Google Doc page is not fine (editable). Keep it static and versioned.

### 4.2 Data safety form

Required for every app, including apps that collect nothing. It must match the privacy policy. Mismatch is one of the most common rejection causes, and it is checked.

Google defines collection as transmitting data off the device. Peer-to-peer transfer is data leaving the device, so "no data collected" is the riskier answer here. Recommended declarations:

| Data type | Declare? | Purpose | Shared with third parties? | Notes |
|---|---|---|---|---|
| Device or other IDs | **Yes** | App functionality | No | The RADX device key/fingerprint is sent to nearby peers. Stable for the install, so it is an identifier. |
| Messages / other in-app messages | **Yes** | App functionality | No | Notice text and replies travel to peer devices. Encrypted in transit: yes. |
| Approximate or precise location | No | — | — | Not collected. The legacy permission exists for discovery only; say so in the policy. |
| Contacts, files, photos, financial info, health, ad ID, analytics, crash logs | No | — | — | Not present. Keep it that way; adding Firebase or Crashlytics later invalidates this row. |

Also on the form:

- "Is all data encrypted in transit?" → **Yes**. Nearby Connections encrypts the channel and replies are end-to-end encrypted.
- "Do users have a way to request data deletion?" → no account exists, so the account-deletion flow does not apply. Provide an in-app "delete all data" action anyway and state that uninstalling removes everything.
- Whether Google counts peer-to-peer transfer as "sharing" is **UNVERIFIED**. Declare as collected, not shared, describe the P2P transfer in the privacy policy, and make both say the same thing.

**Backup caveat.** With `allowBackup="true"` (`AndroidManifest.xml:5`), Android may copy app data, including SQLite, to the user's Google Drive backup. That is data leaving the device under a system service you did not write. Either set `android:allowBackup="false"`, or add `dataExtractionRules` that exclude the database, and then say which choice you made in the privacy policy. Do not ship "nothing ever leaves the phone" while backup is on.

### 4.3 Content rating

- The IARC questionnaire is mandatory. Unrated apps can be removed from Play.
- Answer honestly about **user-to-user interaction**: RADX lets people send notices and replies to each other. Say yes. That is the answer that affects the rating.
- Answer no to ads, no to purchases, no to location sharing, no to personal-information sharing.
- Expect a low rating (roughly PEGI 3 / Everyone). The rating follows the questionnaire, not the audience you wish you had.

### 4.4 Ads

- Declare **No ads**. True today: no ad SDK, no sponsor banners.
- If a campus sponsor logo or "brought to you by" panel is added later, revisit this declaration. A paid placement is commercial content, and misdeclaring is a suspension-level offence, not a warning.

### 4.5 Target audience

- Declare the honest age group. For a diploma/campus app, 13+ or 18+ is defensible; under-13 pulls RADX into the Families policy, which brings restrictions on identifiers and location that this design does not need.
- Do not select "Designed for Families" to look friendlier. It changes which policies apply to you.

### 4.6 Other App content items

| Item | RADX answer |
|---|---|
| Permissions declaration form | Not required. No restricted permissions. |
| Foreground service declaration | Required **only** if you ship a background broadcasting service. See §3.4. |
| Sign-in details / reviewer instructions | No login exists. Use the free-text field to explain the two-phone requirement. This is the single most valuable field in the console. |
| News app declaration | Answer "No". Campus notices are not journalism. Answering yes invites a different policy set. |
| Government apps declaration | "No". A student project is not a government app, even on a public campus. Do not present it as official college software unless the college has authorised that in writing. |
| Account deletion URL | Not applicable. No accounts. |

---

## 5. Review risks specific to this app

### 5.1 The two-phone problem (highest risk)

The core function cannot be exercised by one reviewer with one device. A reviewer who taps "broadcast" and sees nothing will conclude the app is broken.

Mitigations, in order of value:

1. **Reviewer instructions** in App content: state plainly that RADX needs two Android phones with Play Services within ~10 m, and describe the 30-second test. Keep it under ~8 lines.
2. **A single-device demo path**: a "see a sample notice" mode that renders a pre-baked signed notice through the same UI, so the app is never an empty screen. Make it visibly a demo, not fake data presented as real.
3. Screenshots that show both roles: one phone broadcasting, one receiving.
4. A short unlisted video link in the listing description (allowed) showing the real two-phone flow.

### 5.2 Empty feed looks like a broken app

Related but separate: Play's minimum-functionality expectations. An app whose first screen is "no notices" with no explanation reads as non-functional.

- Ship a first-run explanation of what appears here and why it may be empty.
- Ship an empty state that says "no notices nearby yet — this is normal outside a broadcast".
- Never seed the feed with fabricated notices presented as real ones. That is a different policy problem (deceptive behaviour) and a worse one.

### 5.3 "Offline" claims that the manifest contradicts

`INTERNET` is declared (`AndroidManifest.xml:40`), and Play Services will add it regardless. If the listing says "works offline, no internet permission" or "no network access", that is a factual mismatch a reviewer can see in one click.

Use claims that are true and specific:

- "No server, no account, no sign-up."
- "Notices travel directly between phones nearby."
- "Nothing is uploaded; there is no backend to upload to."

Avoid: "no internet permission", "100% offline", "cannot access the network".

### 5.4 Impersonation and IP

A campus app that uses a college name, crest, or "official" framing without authorisation falls under Misrepresentation and IP policy. Consequences range from rejection to takedown after launch.

- Neutral branding, your name as developer, "unofficial student project" in the description.
- Written permission before any institutional mark. A supervisor's verbal approval is not permission from the institution.
- Check that "RADX" does not collide with an existing app or trademark before first upload. Renaming after publication is not possible without a new listing.

### 5.5 Peer-to-peer, payload, and abuse policy

There is no policy banning P2P apps. There are policies about what you send.

- Signed text notices are fine.
- Do **not** add APK sharing, self-update, or "install this file" flows. `REQUEST_INSTALL_PACKAGES` is restricted and P2P file transfer is explicitly scrutinised.
- Do not add remote config or a webview that loads remote content. That converts an offline app into a thin client and changes the whole review posture.
- Keep the payload schema fixed and signed. Unsigned or unvalidated payloads become a malware-policy question rather than a bug.

### 5.6 Sensitive permission set

Nearby devices plus legacy location is a permission profile associated with tracking apps. Expect a question even though the use is legitimate.

- Explain in-app, before the runtime prompt, what nearby access is for. Play's prominent-disclosure requirement applies to location on Android ≤32 and is good practice everywhere.
- Do not request all permissions at launch. Contextual requests reduce both user denial and reviewer scepticism.
- If the app asks for fine location and then shows no map, no distance, and no location, a reviewer will wonder why. Either remove the Wi-Fi medium or explain it in one sentence in the reviewer notes.

### 5.7 Closed-test quality signal

The production access questionnaire asks what you tested. "12 testers installed it and never opened it" is a weak answer and can delay approval. Have testers actually exchange notices between two phones, and say so.

---

## 6. What cannot be automated

Anything below is a human or calendar dependency. No script, CI job, or agent can do these, and no third party can promise the outcome.

| Item | Why it cannot be automated | Realistic cost |
|---|---|---|
| Phone number + email verification | Sent to a human-held phone and inbox | Minutes, once |
| Identity verification | Government ID + selfie reviewed by a third party; can be rejected for image quality or name mismatch | Hours to days, possibly a retry |
| Device verification | Requires the owner signed in on a real, non-rooted Android 10+ phone via the Play Console app | Minutes, but only the owner can do it |
| D-U-N-S (organisation route) | External agency, manual review | Days to weeks |
| 14-day closed test | Calendar time; 12 testers must stay opted in continuously. Opting out resets the clock for that tester | 14 days, minimum |
| Review queue | No published SLA, no expedite path for a student project | 1–7 days per submission, **UNVERIFIED** |
| Approval itself | Human/ML policy decision. A clean build can still be rejected, and a rejection can be appealed but not guaranteed | Unknown |
| Account recovery | Owner only, through Play Console | Days |

**Nobody can promise approval.** Not a supervisor, not an agency, not this document. The realistic goal is to remove every reason for rejection that is under your control, then wait.

Schedule backwards from the viva: 14 days of closed test + verification + at least one review cycle. If the viva is inside three weeks, plan on **internal testing**, not production.

---

## 7. Checklist

### Before you create the account

- [ ] Decide personal vs organisation. Default: personal. (owner)
- [ ] Confirm your country is supported for Play Console registration. (owner)
- [ ] Card in the owner's name that can take a US$25 charge. (owner)
- [ ] Decide the final `applicationId`. `com.radx.app` is permanent after publish. (owner/dev)
- [ ] Check the name "RADX" for existing apps/trademarks. (owner)
- [ ] Decide whether the college name/crest appears anywhere. If yes, get written permission first. (owner)

### Account setup

- [ ] Pay the US$25. (owner only)
- [ ] Complete identity verification with a clear ID and matching name. (owner only)
- [ ] Enable 2-step verification. (owner only)
- [ ] Complete device verification on a real phone via the Play Console app. (owner only)
- [ ] Invite teammates with the minimum permissions they need. (owner)

### Build

- [ ] `targetSdk 36` and `compileSdk 36` confirmed in the released artifact. (dev) — already true
- [ ] `versionCode` incremented for every upload. (dev)
- [ ] Release build signed with the upload key. (dev)
- [ ] Keystore and passwords out of the repo; offline backup exists. (dev)
- [ ] `git log --all -- '*.jks' '*.keystore'` returns nothing. (dev)
- [ ] Decide: Wi-Fi medium or Bluetooth/BLE only. Bluetooth-only removes every location permission. (dev)
- [ ] Nearby Connections permissions added to the manifest, capped as in §3.1. (dev)
- [ ] `uses-library com.google.android.gms required="true"` if the app cannot run without Play Services. (dev)
- [ ] Decide `allowBackup`: false, or `dataExtractionRules` excluding the database. (dev)
- [ ] Permissions requested in context, not at launch. (dev)
- [ ] In-app disclosure shown before any location prompt on Android ≤32. (dev)
- [ ] No APK sharing, self-update, or remote webview content. (dev)

### Declarations

- [ ] Privacy policy written, hosted on a public HTTPS URL, no login, not a PDF. (owner)
- [ ] Privacy policy also reachable inside the app. (dev)
- [ ] Policy names the app/developer, gives a contact, covers nearby devices, P2P transfer, retention, deletion, Play Services. (owner)
- [ ] Data safety form completed: device IDs + messages, app functionality, not shared, encrypted in transit. (owner)
- [ ] Data safety text and privacy policy agree word for word on P2P transfer. (owner)
- [ ] Content rating questionnaire completed, user-to-user interaction answered yes. (owner)
- [ ] Ads declared "No". (owner)
- [ ] Target audience declared honestly; not under-13. (owner)
- [ ] News app: No. Government app: No. (owner)
- [ ] Foreground service declaration completed **only if** you ship background broadcasting. (owner)

### Review readiness

- [ ] Reviewer instructions written: two phones, Play Services, ~10 m, 30 seconds. (owner)
- [ ] Single-device demo/sample-notice path exists so the app is never blank. (dev)
- [ ] Empty state explains itself. (dev)
- [ ] Screenshots show both organiser and student roles. (owner)
- [ ] Short two-phone demo video, unlisted, linked in the description. (owner)
- [ ] Listing never claims "no internet permission" or "100% offline". (owner)
- [ ] Listing states the Play Services requirement in the first paragraph. (owner)
- [ ] Pre-review checks in Play Console run clean. (owner)
- [ ] Internal test with 2 real phones passes end to end. (dev)
- [ ] 12 testers recruited and briefed, if going to production. (owner)
- [ ] Managed publishing considered, so an approval does not go live mid-viva. (owner)

---

## 8. Sources

Checked 11 December 2026.

- Target API level requirements — <https://support.google.com/googleplay/android-developer/answer/11926878>
- Meet Play's target API requirement — <https://developer.android.com/google/play/requirements/target-sdk>
- Get started with Play Console (US$25, identity verification) — <https://support.google.com/googleplay/android-developer/answer/6112435>
- Required information for a developer account (personal vs organisation, D-U-N-S, public details) — <https://support.google.com/googleplay/android-developer/answer/13628312>
- Device verification for new accounts — <https://support.google.com/googleplay/android-developer/answer/14316361>
- App testing requirements for new personal accounts (12 testers / 14 days) — <https://support.google.com/googleplay/android-developer/answer/14151465>
- Use Play App Signing — <https://support.google.com/googleplay/android-developer/answer/9842756>
- Sign your app — <https://developer.android.com/studio/publish/app-signing>
- Nearby Connections: get started (permission block) — <https://developers.google.com/nearby/connections/android/get-started>
- Bluetooth permissions and `neverForLocation` — <https://developer.android.com/develop/connectivity/bluetooth/bt-permissions>
- Nearby Wi-Fi devices permission — <https://developer.android.com/develop/connectivity/wifi/wifi-permissions>
- Foreground service types (Android 14) — <https://developer.android.com/about/versions/14/changes/fgs-types-required>
- Play foreground service declaration — <https://support.google.com/googleplay/android-developer/answer/13392821>
- User Data policy, privacy policy requirement — <https://support.google.com/googleplay/android-developer/answer/10144311>
- Prepare your app for review (App content, ads, ratings) — <https://support.google.com/googleplay/android-developer/answer/9859455>
- Data safety form — <https://support.google.com/googleplay/android-developer/answer/10787469>
- Permissions and APIs that access sensitive information — <https://support.google.com/googleplay/android-developer/answer/16558241>
- Android developer verification (context for non-Play distribution) — <https://developer.android.com/developer-verification/guides>

---

## 9. Open items to resolve

Things I could not confirm, listed so they are not mistaken for settled.

1. **UNVERIFIED** — Exact turnaround for identity verification in your country in 2026.
2. **UNVERIFIED** — Whether Google counts peer-to-peer device-to-device transfer as "sharing" on the Data safety form. Declaring as collected and describing it in the policy is the conservative reading.
3. **UNVERIFIED** — Whether Android 15/16 time limits apply to the `connectedDevice` foreground service type.
4. **UNVERIFIED** — Current D-U-N-S turnaround, if the organisation route is chosen.
5. **UNVERIFIED** — Whether the "News app" declaration is triggered by campus announcement content. Answer "No", but be ready to justify it.
6. **UNVERIFIED** — Whether `ACCESS_FINE_LOCATION` on API 31–32 triggers an additional reviewer question for this app class, beyond the standard permission review.
7. **Watch item** — From 25 Aug 2027, apps targeting API 37+ need a Play declaration for the new local network permission. Not a 2026 issue, but it will touch peer-to-peer apps.
8. **Watch item** — Android developer verification applies from 30 Sep 2026 in Brazil, Indonesia, Singapore and Thailand, with wider rollout in 2027. If any distribution happens outside Play in those regions, package-name registration becomes relevant.
