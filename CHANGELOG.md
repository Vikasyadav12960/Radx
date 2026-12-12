# Changelog

## 0.2.0-rc.1

* Added mutually authenticated TLS 1.3 for network messaging, certificate-bound node IDs, bounded connection handling and correlated receiver receipts.
* Restricted plaintext UDP commands to loopback. Network deployments moving from 0.1.0 need credentials, the secure commands and TCP firewall access.
* Added binary stdin, independent TLS interoperability tests, dependency auditing, cross-platform release checks, checksummed packages and a credential provisioning guide.

## 0.1.0 · 2026-12-02

* Added the version 1 binary envelope, a 1200-byte frame cap and strict decoding. Registered 14 operation codes and implemented MESSAGE delivery.
* Added a replaceable frame transport and IPv4/IPv6 UDP socket support, addressed messages, bounded duplicate suppression and receive timeouts.
* Added the foreground listener, one-shot sender and receiver, version/help commands and local round-trip diagnostics and benchmark.
* Verified x86-64 Windows GNU release compilation and IPv4 and IPv6 loopback, including separate CLI processes. Unit and integration coverage includes malformed datagrams and deterministic byte mutations.
* Licensed the project under MIT and documented setup, the wire format, the development roadmap and the physical range test method.

This release exchanges experimental unauthenticated plaintext. Discovery, acknowledgements, retries, encryption, direct radio setup and relaying are scheduled in later milestones.
