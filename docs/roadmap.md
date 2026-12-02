# Development roadmap

| Version | Scope | Status |
|---|---|---|
| 0.1.0 | Rust CLI, binary envelope, UDP transport, unit and integration tests, Windows loopback | Implemented and verified on Windows GNU. MSVC installation pending on the reference machine |
| 0.2.0 | Two-device interoperability, opt-in discovery, peer state and bidirectional sessions | Planned. Add correlated ACKs, bounded retries with backoff, timeout and delivery reporting |
| 0.3.0 | Wi-Fi Direct and local AP compatibility, adapter diagnostics, physical link measurements | Planned. Test driver support and private-network firewall behavior per machine |
| 0.4.0 | Verified device identities and end-to-end encryption | Planned. Select reviewed protocols and libraries for Ed25519 identity, X25519 key agreement and authenticated encryption. Specify trust bootstrap, key storage, key rotation, nonce uniqueness and replay windows |
| 0.5.0 | Reconnection, persistent outbound queues and transport selection | Planned. Measure candidate links, investigate TCP and Bluetooth/BLE, and add bounded fragmentation/reassembly for constrained transports |
| 0.6.0 | Offline dashboard | Planned. Local-only access, peer directory, messages, topology, inspection, signal/latency/loss, encryption, delivery history, range tests and configuration |
| 0.7.0 | Multi-hop messaging | Planned. Explicit relay opt-in, route discovery, loop prevention, storage bounds and store-and-forward delivery |
| 1.0.0 | Stable release | Planned. Interoperability matrix, range evidence, security audit, performance review and Windows distribution |

## Radio and operating-system boundaries

The UDP implementation needs an IP path. On an offline Wi-Fi LAN the operating system routes datagrams to the adapter. The Wi-Fi hardware, firmware and driver control link-layer transmission, channel access, rate selection and RF modulation. Loopback bypasses the adapter altogether.

* **Wi-Fi Direct:** investigate OS-mediated discovery, pairing and group formation, then reuse UDP over the resulting IP link. Test both peers' roles, drivers and permissions. Ordinary Wi-Fi association alone does not establish Wi-Fi Direct compatibility. [Microsoft Wi-Fi Direct API](https://learn.microsoft.com/en-us/windows/win32/nativewifi/using-the-wi-fi-direct-api)
* **Bluetooth:** evaluate a paired Classic service and a BLE GATT service separately. BLE characteristics need a mapping from bounded RADx frames to negotiated transfer sizes, flow control and reassembly. A compatible phone application is a separate deliverable. [Microsoft Bluetooth LE overview](https://learn.microsoft.com/en-us/windows/apps/develop/devices-sensors/bluetooth-low-energy-overview)
* **Signal:** record the observation's source, units, peer/link and time. With an infrastructure AP, a station's association metric describes its link to the AP. It cannot directly measure the other laptop's RSSI. Mark unavailable data as missing.
* **Raw sockets and external radios:** Windows raw IP access depends on provider support and privileges. It operates at the IP layer. Optional external-radio work needs an explicitly supported device interface, operator consent and compliance with local band, channel and transmit-power restrictions. [Microsoft raw socket documentation](https://learn.microsoft.com/en-us/windows/win32/winsock/tcp-ip-raw-sockets-2)

## Physical range experiments

All eight distances are pending. The 300-metre target depends on both radios, antennas, obstructions, interference, link mode and local operating limits.

1. Use two consenting peers. Record adapter models, OS/driver versions, software build, network mode, band/channel, payload size, antenna height/orientation and line of sight. For an AP configuration, record AP placement and each station's distance to it.
2. Measure at **10, 25, 50, 100, 150, 200, 250 and 300 metres**. Keep the link mode, message size and pacing fixed. Run both directions independently. Record association failures as outcomes.
3. For each run submit a known count of uniquely numbered messages, retain both endpoint logs, and record the reception deadline. Count unique IDs observed by the receiver. Report application delivery as unique received / submitted, with missing and duplicate counts separately. Record local submission failures separately. Once retries exist, record first-attempt and eventual delivery separately.
4. For latency use a correlated echo on the originating device's monotonic clock. Report sample count, median and p95 RTT with timeout count. For signal use only a supported adapter measurement. Save raw logs and indicate missing readings. The v0.1.0 loopback benchmark has no physical distance.

## Reference session

Windows reported a Realtek 8852BE Wireless LAN WiFi 6 PCI-E NIC up, Ethernet disconnected and a present Bluetooth radio with status OK. The session exercised only localhost. Direct-peer signal measurements, phone compatibility, two-laptop communication and physical range remain unverified.
