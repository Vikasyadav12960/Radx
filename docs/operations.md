# Operating a RADx peer

## Provision identities

Use a dedicated private CA for each group of devices permitted to message each other. Each CA-issued device can send to any listener trusting that CA. Assign exactly one unique numeric ID per device. Issue a single DNS subject alternative name of the form `node-23.radx.invalid` on each leaf. The name is checked against the numeric ID locally and on the peer. Connecting uses the numeric socket address and requires no DNS lookup. Restrict the issuer to exact, single-node names. A wildcard or multi-name certificate would authorize additional IDs.

Use your existing private PKI, or use the OpenSSL 3 commands below. Work in fresh directories outside the repository. On Unix, use `umask 077` before creating keys. On Windows, restrict the identity directory ACL to the service account and administrators before generating the key. Keep system clocks accurate enough to validate certificate lifetimes.

**On the offline issuer**, create a dedicated CA once. OpenSSL prompts for a passphrase to encrypt its private key. Store a protected backup of that key.

```text
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -sha256 -days 365 -subj "/CN=RADx fleet CA" -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -keyout ca.key -out ca.pem
```

**On each device**, create a new key and certificate request in its restricted identity directory. This example enrolls node 23. For node 17, substitute 17 in the request and in the issuer's extension file and filenames.

```text
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -subj "/CN=node-23" -keyout key.pem -out node-23.csr
```

Transfer only the CSR to the issuer. Verify ownership of the device and its assigned ID before signing. On the issuer create `node-23.ext` with the following ASCII contents.

```ini
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth,clientAuth
subjectAltName=DNS:node-23.radx.invalid
```

Sign with the issuer-controlled extensions. Repeat for each authorized device.

```text
openssl x509 -req -in node-23.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -sha256 -extfile node-23.ext -out node-23.pem
openssl verify -CAfile ca.pem -purpose sslclient node-23.pem
openssl verify -CAfile ca.pem -purpose sslserver -verify_hostname node-23.radx.invalid node-23.pem
```

Deliver the signed leaf as `cert.pem` and the public CA certificate as `ca.pem` through an authenticated channel. Confirm the CA fingerprint against the issuer's `openssl x509 -in ca.pem -noout -fingerprint -sha256`. Keep `key.pem` on the device that generated it. Each device needs these three files. If using intermediates, put the leaf first in `cert.pem`, followed by its intermediate certificates.

## Run and observe

Run the listener under an unprivileged account. Set `RADX_IDENTITY_DIR` to its absolute credential directory. Bind to the intended interface and allow inbound TCP on the chosen port from the intended peers. Binding without an address uses loopback. Configure your process supervisor to run `radx secure start NODE IP:PORT` in the foreground, capture stdout and stderr separately, and restart on process failure.

Stdout contains the actual delivered messages. Restrict access and configure retention and rotation for any retained output. The receiver acknowledges after flushing stdout. Keep the output consumer running. A blocked pipe can stall delivery. RADx has no persistent inbox or automatic retry. A receipt does not confirm disk persistence or human consumption.

The continuous listener processes eight connections concurrently with a bounded queue. Each accepted socket has a five-second network I/O deadline. Session failures are reported on stderr at counts 1, 2, 4, 8 and so on. A failed credential load, bind or send exits nonzero. For a health check, send a known test message over TLS and verify the matching ID on both endpoints. The `diagnostics` command checks local UDP only.

Stop the foreground listener with Ctrl+C or stop its supervisor. In-flight messages can have an unknown outcome. For planned upgrades, pause senders, wait for outstanding receipts, replace the executable and restart the listener with the same credentials. Keep the previous compatible TLS binary for rollback. Restrict firewall exposure while investigating a failed rollout.

## Rotation and incident response

Renew before expiry. Generate a fresh private key and CSR, sign a new leaf for the same assigned ID, stage all three files together in a new restricted directory, switch the configured directory and restart. Senders load credentials per invocation. Listeners load them at startup. Confirm communication in both directions before retiring the previous key.

This profile does not consult CRLs or OCSP. If a key is lost or compromised, isolate the affected device and stop listeners that trust it. For immediate cryptographic exclusion, establish a new dedicated CA, re-enroll the remaining devices, replace the trust bundle on every peer and restart all listeners before resuming service. Issuing a replacement leaf alone leaves the earlier certificate valid until expiry.

## Release acceptance

Build from the intended revision with the lockfile. Run the README checks, review the RustSec audit and verify the ZIP against its checksum from a trusted build. On Windows use `Get-FileHash -Algorithm SHA256 <archive.zip>`. On Linux use `sha256sum -c <archive.zip.sha256>`. A checksum detects corruption. Authenticate the source of the checksum and binary before installation.

Run a two-device exchange in both directions on the intended network and verify matching receipt IDs. Confirm that a device outside the trusted group fails, that the service restarts with the intended credentials, and that the output destination has adequate space and permissions. Record the build, OS, link, message counts and timeout counts. Measure the expected concurrent load on the actual hardware before setting a service-level target. Physical range and deployment-specific capacity require measurements.