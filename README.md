# RADx

**Radio-Assisted Decentralized Exchange**

Communication Beyond Connectivity.

RADx v0.1.0 exchanges binary-framed messages between explicitly addressed UDP endpoints. It runs offline using Rust's standard library. Once two devices have a local IP path, sending needs no account, SIM, internet service or central messaging server.

**Security status:** experimental plaintext. Anyone on the path can read traffic, and a sender can claim another node's ID. Use consenting peers and nonsensitive test messages.

## Open the repository in VS Code

On the development laptop, open PowerShell and run:

```powershell
Set-Location -LiteralPath 'C:\Users\Zexx\OneDrive\Desktop\radx'
code .
```

Alternatively, in VS Code choose **File > Open Folder…** and select the `radx` folder containing `Cargo.toml`. Open **Source Control** (`Ctrl+Shift+G`) to view the local Git repository. Choose **Terminal > New Terminal** to run the commands below from the project root.

## Try a local exchange

Build with `cargo build --release --locked`. Open two PowerShell terminals in the project directory. In the first, start a receiver with device ID 23.

```powershell
.\target\release\radx.exe start 23
```

In the second, send a message from device 17.

```powershell
.\target\release\radx.exe send 17 23 127.0.0.1:47821 "Hello from device 17"
```

Compare the `id` in the sender's `submitted` event with the receiver's `received` event. A send can succeed while the receiver is offline. Stop the foreground listener with Ctrl+C. For a single message, `receive 23` exits after delivery or a 30-second timeout.

```powershell
.\target\release\radx.exe diagnostics
.\target\release\radx.exe benchmark 100
.\target\release\radx.exe help
```

Diagnostics exchange and verify one message in each direction using two local UDP sockets. The benchmark times the same round trip repeatedly, including encoding, decoding and application processing. All reported timings apply to localhost.

## Two laptops on an existing local link

Join both consenting machines to a private Wi-Fi network or a supported local hotspot. Each needs a compatible RADx executable. The default listener binds to loopback. Run `ipconfig` on the receiving Windows laptop and pass its actual Wi-Fi address as the bind address. For a receiver whose address is 192.168.1.42, the two commands are:

```powershell
# On the receiving laptop
.\target\release\radx.exe start 23 192.168.1.42:47821
# On the sending laptop
.\target\release\radx.exe send 17 23 192.168.1.42:47821 "Local link test"
```

To reply, start a listener for 17 on the first sender's Wi-Fi address and send to that listener. Each `send` process uses an ephemeral source port. Check the destination IP, UDP port and node ID if reception fails. AP client isolation and host firewalls can block peer traffic. Where needed, permit the RADx executable on the test machine's private network. Physical two-device interoperability remains to be measured.

## Windows build setup

The reference build used Rust 1.100.1 on x86-64 Windows with the GNU toolchain. This checkout has a local rustup directory override. The manifest and lockfile have no third-party dependencies. Once a toolchain and its linker are installed, `cargo build --release --locked --offline` works without network access.

If Cargo is missing from the current PowerShell PATH, run:

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
```

For the MSVC target, install the Microsoft C++ toolset and Windows SDK. In an **administrator PowerShell**, run:

```powershell
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --source winget --override "--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

For an existing Build Tools installation, open **Visual Studio Installer → Modify → Desktop development with C++** and include the x64/x86 MSVC tools and a Windows SDK. Open a fresh x64 Native Tools Command Prompt, change to this checkout, then verify with `where.exe link.exe` and `cargo +stable-x86_64-pc-windows-msvc test --locked`. After success, `rustup override unset` restores this machine's default MSVC selection in the checkout. [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) · [Microsoft workload components](https://learn.microsoft.com/en-us/visualstudio/install/workload-component-id-vs-build-tools?view=vs-2022)

To reproduce the GNU configuration in another Windows checkout:

```powershell
rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal --component rustfmt --component clippy
rustup override set stable-x86_64-pc-windows-gnu
```

Use `1.100.1-x86_64-pc-windows-gnu` in place of `stable-x86_64-pc-windows-gnu` in both commands to select the exact tested release.

## Architecture

| Component | Responsibility |
|---|---|
| `src/protocol/` | Bounded binary encoding and decoding, version and field checks |
| `src/transport/` | Frame transport contract with an associated address type and a receive deadline |
| `src/transport/udp.rs` | Datagram transmission, reception, oversize detection, socket timeouts |
| `src/core/` | Address matching, message IDs, duplicate suppression and delivery to the caller |
| `src/main.rs` | Foreground CLI, structured terminal events and loopback measurements |

Blocking sockets fit the single-listener foundation. The core accepts any implementation of the transport trait. The CLI uses numeric endpoints to avoid DNS dependencies. Device IDs are operator-assigned. Future discovery, cryptography, routing, storage and dashboard modules have milestones in the roadmap.

## Verification

```powershell
cargo fmt --check
cargo check
cargo clippy --all-targets -- -D warnings
cargo test
cargo build --release
```

The suite covers a wire fixture, malformed input, deterministic byte mutations, maximum-size datagrams, receive timeouts, duplicate filtering and separate CLI processes. Physical tests need a second participant and measured distance. [Protocol specification](docs/protocol.md) · [Roadmap and radio tests](docs/roadmap.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
