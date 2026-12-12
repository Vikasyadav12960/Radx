# RADx

RADx (Radio-Assisted Decentralized Exchange) is an offline-first messaging project for small, explicitly addressed notices. This repository contains a Rust CLI, an experimental Android/Capacitor app and independent protocol models and tests.

The native network CLI uses mutual TLS 1.3 over TCP, authenticates both devices against a private certificate authority and returns a receipt after the receiver flushes the delivery event. Devices do not need internet access after provisioning.

## Repository status

| Component | Status |
|---|---|
| Rust version 1 wire codec and UDP transport | Implemented and locally tested |
| Mutually authenticated TLS network CLI | Implemented; Windows loopback and cross-platform release checks pass |
| Android Nearby Connections direct-notice milestone | Implemented for physical-device testing; radio acceptance remains open |
| Discovery, relays, persistent queues, retries and radio-specific ranges | Planned |

The current Android milestone exchanges session-local notices over Google Play Services Nearby Connections. It requires an Android device or physical-device test; emulation cannot exercise radio discovery. The native CLI's secure commands use an existing IP link and private certificates.

## Run two peers

Install the executable for each machine and provision a unique certificate for each node. The credential directory contains `ca.pem`, `cert.pem` and `key.pem`. The following PowerShell example uses node 23 at 192.168.1.42 and node 17 as the sender. Replace the IP address and directories with your own. [Credential setup and operations](docs/operations.md)

On the receiving machine:

```powershell
$env:RADX_IDENTITY_DIR = 'C:\radx\identity-23'
.\radx.exe secure start 23 192.168.1.42:47821
```

On the sending machine:

```powershell
$env:RADX_IDENTITY_DIR = 'C:\radx\identity-17'
.\radx.exe secure send 17 23 192.168.1.42:47821 "Local link test"
```

The receiver prints `event=received`. The sender exits successfully when it verifies a matching receipt and prints `event=acknowledged`. The receipt confirms the receiver wrote and flushed its output. A lost connection after transmission leaves delivery uncertain. Retrying can deliver a second copy.

Use `secure receive` for a one-shot receiver with a 30-second deadline. `secure send FROM TO DEST --stdin` accepts 1–1152 bytes through standard input and keeps the message out of the command line. UTF-8 input is printed as escaped text and binary input as hex. On Linux set the variable with `export RADX_IDENTITY_DIR=/path/to/identity` and run `./radx`.

## Android nearby notice app

The Android app in `app/` uses Capacitor and Google Play Services Nearby Connections for foreground, session-local notices. It has no internet dependency for discovery or transfer, but Play Services must be installed.

```powershell
cd app
npm ci
npx --no-install cap sync android
cd android
.\gradlew assembleDebug testDebugUnitTest lintDebug
```

On Linux or macOS, use `./gradlew assembleDebug testDebugUnitTest lintDebug`. The debug APK is written to `app/android/app/build/outputs/apk/debug/app-debug.apk`.

Install the same APK on two or more physical Android devices and follow [the Android README](app/README.md) and [the device test plan](docs/device-test.md). Grant the requested nearby permissions and disable internet access where the test calls for it. The JavaScript protocol/model tests and Android build do not prove real radio range or delivery.

## Local diagnostics

```powershell
.\radx.exe diagnostics
.\radx.exe benchmark 100
.\radx.exe help
```

Diagnostics and the benchmark use UDP loopback. The original `start`, `receive` and `send` commands still support local plaintext UDP experiments. From two terminals, run `radx receive 23` and `radx send 17 23 127.0.0.1:47821 hello`. Existing v0.1 LAN users must provision certificates on both devices, switch to the `secure` commands and update firewall rules to allow TCP on the configured port. The low-level Rust UDP transport remains available to library callers.

## Build and verify

Install stable Rust, Cargo and a C build toolchain. Windows MSVC builds require the Visual Studio C++ build tools and Windows SDK. Windows GNU builds need MinGW-w64 GCC and binutils on PATH. Linux builds require a host C compiler and linker. The release tests use Python 3 and OpenSSL 3. Set `OPENSSL` to the executable path if it is outside PATH.

```text
cargo fetch --locked
cargo fmt --all --check
cargo clippy --all-targets --locked --offline -- -D warnings
cargo test --release --locked --offline
cargo build --release --locked --offline
python tests/secure_exchange.py target/release/radx.exe
python scripts/package.py
```

Use `target/release/radx` for the Python test on Linux. Packaging produces a ZIP and a SHA-256 file in `target/dist/`. CI checks dependencies against RustSec and builds on Windows and Ubuntu. Use the [operations guide](docs/operations.md) for acceptance testing on the intended link.

Run the Android and protocol checks from the repository root:

```text
node --test qa/protocol/*.test.mjs qa/nearby-ui.test.mjs
cd app
npm ci
npx --no-install cap sync android
cd android
./gradlew assembleDebug testDebugUnitTest lintDebug
```

For npm commands on Windows, run the `app/` commands shown in the Android section.

## Project layout

| Path | Responsibility |
|---|---|
| `src/protocol/` | Versioned frame codec and size limits |
| `src/core/` | Addressed messages, identifiers and UDP duplicate suppression |
| `src/transport/` | Frame transport contract and UDP implementation |
| `src/secure.rs` | TLS identities, session limits and receipts |
| `src/main.rs` | Commands, terminal output and loopback diagnostics |
| `app/` | Capacitor Android app and nearby-notice bridge |
| `app/android/` | Android Gradle project |
| `qa/` | Protocol reference model and nearby UI tests |
| `docs/device-test.md` | Physical Android acceptance cases |

[Wire specification](docs/protocol.md) · [Roadmap and physical range tests](docs/roadmap.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)