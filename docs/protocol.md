# RADx wire protocol v1

The v0.1.0 plaintext profile carries one packet in one UDP datagram. Multibyte integers are unsigned and big-endian. The maximum datagram payload is 1200 bytes including the 48-byte RADx header. The cap bounds memory use and leaves room for IP and UDP headers on common paths. A smaller path MTU can still cause loss or fragmentation.

| Byte offset | Width | Field | v1 interpretation |
|---:|---:|---|---|
| 0 | 4 | Magic | ASCII RADX, hex 52 41 44 58 |
| 4 | 1 | Version | 1 |
| 5 | 1 | Operation | Numeric code below |
| 6 | 2 | Flags | Zero |
| 8 | 8 | Sender ID | Nonzero, operator-assigned |
| 16 | 8 | Receiver ID | Nonzero, explicitly addressed |
| 24 | 8 | Message ID | Nonzero sender-scoped correlation token |
| 32 | 4 | Sequence | Zero for a complete v0.1.0 message |
| 36 | 8 | Timestamp | Sender's milliseconds since the Unix epoch |
| 44 | 1 | TTL | Remaining hops, at least one. Local send uses one |
| 45 | 1 | Authentication trailer length | Zero for this profile |
| 46 | 2 | Payload length | Byte count, up to 1152 |
| 48 | variable | Payload | Exactly the declared number of bytes |

### Operation registry

| Code | Name | Code | Name |
|---:|---|---:|---|
| 1 | HELLO | 8 | NACK |
| 2 | DISCOVERY | 9 | PING |
| 3 | HANDSHAKE | 10 | PONG |
| 4 | CONNECT | 11 | RELAY |
| 5 | DISCONNECT | 12 | ROUTE_REQUEST |
| 6 | MESSAGE | 13 | ROUTE_RESPONSE |
| 7 | ACK | 14 | ERROR |

The codec recognizes these envelope types. The v0.1.0 engine delivers only MESSAGE with sequence zero. Other operations have reserved codes and no application behavior in this release. MESSAGE carries 1 to 1152 opaque bytes. The CLI sends UTF-8, escapes text on output, and renders binary payloads in hex.

### Receiver contract

1. Drop a datagram if it exceeds the frame limit or lacks the entire header.
2. Check magic, version, operation, flags, authentication length, identifiers and hop limit. Require an exact payload length and reject trailing bytes. An unknown version or extension must be dropped as a whole.
3. Deliver only a complete message addressed to the configured node. Suppress repeated sender-ID/message-ID pairs among the last 256 accepted messages. The cache is in memory and eviction follows arrival order.
4. A receive deadline covers all discarded frames. Each successful CLI send means the local socket accepted the datagram. Packet loss, reordering and sender impersonation are possible. The timestamp is informational and clocks need no synchronization.

The fixture in [tests/protocol.rs](../tests/protocol.rs) specifies a complete frame with independent expected field values. This example carries the two-byte payload `hi`.

```text
52 41 44 58 01 06 00 00  01 02 03 04 05 06 07 08
09 0a 0b 0c 0d 0e 0f 10  11 12 13 14 15 16 17 18
19 1a 1b 1c 1d 1e 1f 20  21 22 23 24 01 00 00 02
68 69
```

### UDP compatibility and security

The envelope version is independent of the application version. The legacy UDP CLI accepts only loopback addresses. Its message ID is a best-effort correlation value. Local software can impersonate a UDP sender.

### TLS stream profile

The network CLI uses TCP with TLS 1.3, mutual certificate authentication and the required ALPN identifier `radx/1`. Both ends trust only the CA bundle loaded from their identity directory. The client verifies the server certificate for `node-<receiver>.radx.invalid`. The server validates the client certificate chain at handshake, then checks the certificate against `node-<sender>.radx.invalid` before delivering the message. No DNS lookup, application negotiation with UDP, or plaintext fallback occurs.

Each direction carries one frame. A two-byte unsigned big-endian length prefixes the complete v1 envelope, including its header. Reject lengths outside 48–1200 before reading the frame. The request must be a MESSAGE with sequence zero, TTL one and the listener's receiver ID. The receiver writes and flushes the delivery event before sending an ACK with empty payload, swapped IDs, the original message ID, sequence zero and TTL one. Its timestamp echoes the request. A client accepts only a matching ACK on the same authenticated connection.

Each new send opens a fresh connection. A sender that loses its receipt cannot determine whether delivery occurred. The CLI does not automatically retry. Re-submission creates a new message ID. The UDP duplicate cache is specific to that transport. TLS connections do not share application-level duplicate history.
