"""Exercise the release executable with fresh identities and an independent TLS peer."""
import contextlib
import os
from pathlib import Path
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import unittest


BINARY = Path(sys.argv.pop(1)).resolve()
OPENSSL = os.environ.get("OPENSSL") or shutil.which("openssl")
HEADER = struct.Struct("!4sBBHQQQIQBBH")


def issue(root, node):
    directory = root / str(node)
    directory.mkdir()
    extension = directory / "extensions.cnf"
    extension.write_text(
        f"subjectAltName=DNS:node-{node}.radx.invalid\n"
        "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n"
        "extendedKeyUsage=serverAuth,clientAuth\n"
    )
    openssl(directory, "req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
            "-nodes", "-subj", f"/CN=node-{node}", "-out", "node.csr", "-keyout", "key.pem")
    openssl(directory, "x509", "-req", "-in", "node.csr", "-CA", root / "ca.pem",
            "-CAkey", root / "ca.key", "-set_serial", str(node), "-days", "2",
            "-extfile", extension, "-out", "cert.pem")
    shutil.copyfile(root / "ca.pem", directory / "ca.pem")
    return directory


def openssl(cwd, *args):
    result = subprocess.run([OPENSSL, *args], cwd=cwd, capture_output=True, timeout=20)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace"))


def authority(root):
    openssl(root, "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
            "-nodes", "-subj", "/CN=Ephemeral RADx test authority", "-days", "2",
            "-addext", "basicConstraints=critical,CA:TRUE",
            "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", "ca.key", "-out", "ca.pem")


def env(identity, crl):
    result = {**os.environ, "RADX_IDENTITY_DIR": str(identity)}
    result.pop("RADX_CRL_FILE", None)
    if crl:
        result["RADX_CRL_FILE"] = str(crl)
    return result


def send(identity, address, payload=b"hello", to=23, sender=17, crl=None):
    return subprocess.run([BINARY, "secure", "send", str(sender), str(to), address, "--stdin"],
                          env=env(identity, crl), input=payload, capture_output=True, timeout=10)


@contextlib.contextmanager
def listener(identity, mode="receive", crl=None):
    proc = subprocess.Popen([BINARY, "secure", mode, "23", "127.0.0.1:0"],
                            env=env(identity, crl), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        ready = proc.stdout.readline().decode()
        if "security=mutual-tls" not in ready:
            raise AssertionError(f"listener failed to start: {ready!r}")
        yield proc, ready.strip().split(" bind=")[1]
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.communicate(timeout=10)


def tls_context(identity, purpose):
    context = ssl.create_default_context(purpose, cafile=str(identity / "ca.pem"))
    context.load_cert_chain(identity / "cert.pem", identity / "key.pem")
    context.set_alpn_protocols(["radx/1"])
    context.minimum_version = ssl.TLSVersion.TLSv1_3
    return context


def frame(op, sender, receiver, token, payload):
    body = HEADER.pack(b"RADX", 1, op, 0, sender, receiver, token, 0, 0, 1, 0, len(payload)) + payload
    return struct.pack("!H", len(body)) + body


class SecureExchange(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        root = Path(temp.name)
        authority(root)
        cls.alice = issue(root, 17)
        cls.bob = issue(root, 23)
        (root / "index.txt").touch()
        (root / "crlnumber").write_text("01\n")
        (root / "crl.cnf").write_text(
            "[ca]\ndefault_ca=issuer\n[issuer]\ndatabase=index.txt\ncertificate=ca.pem\n"
            "private_key=ca.key\ncrlnumber=crlnumber\ndefault_md=sha256\ndefault_crl_days=1\n"
            "crl_extensions=ext\n[ext]\nauthorityKeyIdentifier=keyid:always\n"
        )
        cls.clean = root / "clean.crl"
        cls.revoked = root / "revoked.crl"
        openssl(root, "ca", "-config", "crl.cnf", "-gencrl", "-out", cls.clean)
        for identity in [cls.alice, cls.bob]:
            openssl(root, "ca", "-config", "crl.cnf", "-revoke", identity / "cert.pem")
        openssl(root, "ca", "-config", "crl.cnf", "-gencrl", "-out", cls.revoked)
        foreign = root / "foreign"
        foreign.mkdir()
        authority(foreign)
        cls.stranger = issue(foreign, 17)
        # Trust Bob while presenting a certificate from an unrelated issuer.
        shutil.copyfile(root / "ca.pem", cls.stranger / "ca.pem")

    def test_binary_message_and_correlated_receipt(self):
        with listener(self.bob) as (proc, addr):
            payload = bytes(range(256)) * 4 + bytes(range(128))
            result = send(self.alice, addr, payload)
            self.assertEqual(result.returncode, 0, result.stderr)
            received, errors = proc.communicate(timeout=5)
            self.assertEqual(proc.returncode, 0, errors)
            self.assertIn(b"event=acknowledged", result.stdout)
            token = next(field for field in result.stdout.split() if field.startswith(b"id="))
            self.assertIn(token, received.split())
            self.assertIn(b"payload=hex:" + payload.hex().encode(), received)

    def test_invalid_peers_do_not_displace_valid_message(self):
        with listener(self.bob) as (proc, addr):
            for identity, to in [(self.stranger, 23), (self.alice, 99)]:
                result = send(identity, addr, b"bad", to=to)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(b"acknowledged", result.stdout)
            host, port = addr.split(":")
            context = tls_context(self.alice, ssl.Purpose.SERVER_AUTH)
            # A real TLS client independently constructs an addressed frame.
            with socket.create_connection((host, int(port)), timeout=5) as tcp:
                with context.wrap_socket(tcp, server_hostname="node-23.radx.invalid") as tls:
                    tls.sendall(frame(6, 42, 23, 123, b"wrong identity"))
                    self.assertEqual(tls.recv(1), b"")
            valid = send(self.alice, addr, b"correct identity")
            self.assertEqual(valid.returncode, 0, valid.stderr)
            received, _ = proc.communicate(timeout=5)
            self.assertEqual(received.count(b"event=received"), 1)
            self.assertIn(b"correct identity", received)

    def test_listener_serves_while_another_client_is_idle(self):
        with listener(self.bob, "start") as (_, addr):
            host, port = addr.split(":")
            with socket.create_connection((host, int(port)), timeout=5):
                for _ in range(2):
                    result = send(self.alice, addr)
                    self.assertEqual(result.returncode, 0, result.stderr)

    def test_invalid_receipt_never_reports_success(self):
        context = tls_context(self.bob, ssl.Purpose.CLIENT_AUTH)
        context.verify_mode = ssl.CERT_REQUIRED
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            sock.listen(1)
            sock.settimeout(5)
            errors = []

            def peer():
                try:
                    with sock.accept()[0] as tcp, context.wrap_socket(tcp, server_side=True) as tls:
                        tls.settimeout(5)
                        with tls.makefile("rb") as inp:
                            size, = struct.unpack("!H", inp.read(2))
                            fields = HEADER.unpack(inp.read(size)[:HEADER.size])
                        tls.sendall(frame(7, 23, 17, fields[6] ^ 1, b""))
                except Exception as exc:
                    errors.append(exc)

            thread = threading.Thread(target=peer)
            thread.start()
            try:
                result = send(self.alice, f"127.0.0.1:{sock.getsockname()[1]}")
            finally:
                thread.join(timeout=8)
            self.assertFalse(errors, errors)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"delivery unknown", result.stderr)
            self.assertNotIn(b"acknowledged", result.stdout)

    def test_revocation_on_both_sides(self):
        for server_crl, client_crl in [(self.revoked, self.clean), (self.clean, self.revoked)]:
            with listener(self.bob, "start", crl=server_crl) as (_, addr):
                result = send(self.alice, addr, crl=client_crl)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(b"acknowledged", result.stdout)
        with listener(self.bob, crl=self.clean) as (_, addr):
            result = send(self.alice, addr, crl=self.clean)
            self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
