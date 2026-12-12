//! One addressed MESSAGE and its receipt per mutually authenticated TLS connection.
use crate::{Result, print_received};
use radx::{
    core::message,
    protocol::{HEADER_LEN, MAX_FRAME, Operation, Packet},
};
use rustls::{
    ClientConfig, ClientConnection, RootCertStore, ServerConfig, ServerConnection, StreamOwned,
    client::{WebPkiServerVerifier, verify_server_name},
    pki_types::{
        CertificateDer, CertificateRevocationListDer, PrivateKeyDer, ServerName, pem::PemObject,
    },
    server::{ParsedCertificate, WebPkiClientVerifier},
};
use std::{
    env,
    io::{self, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    num::NonZeroU64,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

const ALPN: &[u8] = b"radx/1";
const SESSION_LIMIT: Duration = Duration::from_secs(5);
const WORKERS: usize = 8;

fn node_name(id: u64) -> Result<ServerName<'static>> {
    Ok(ServerName::try_from(format!("node-{id}.radx.invalid"))?)
}

struct Identity {
    roots: RootCertStore,
    crls: Vec<CertificateRevocationListDer<'static>>,
    chain: Vec<CertificateDer<'static>>,
    key: PrivateKeyDer<'static>,
}

fn certificates(path: &Path) -> Result<Vec<CertificateDer<'static>>> {
    let certs = CertificateDer::pem_file_iter(path)
        .and_then(Iterator::collect::<std::result::Result<Vec<_>, _>>)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if certs.is_empty() {
        return Err(format!("no certificates in {}", path.display()).into());
    }
    Ok(certs)
}

impl Identity {
    fn load(id: NonZeroU64) -> Result<Self> {
        let dir = PathBuf::from(
            env::var_os("RADX_IDENTITY_DIR")
                .filter(|v| !v.is_empty())
                .ok_or("set RADX_IDENTITY_DIR to this node's credential directory")?,
        );
        let mut roots = RootCertStore::empty();
        for cert in certificates(&dir.join("ca.pem"))? {
            roots.add(cert)?;
        }
        let chain = certificates(&dir.join("cert.pem"))?;
        verify_server_name(
            &ParsedCertificate::try_from(&chain[0])?,
            &node_name(id.get())?,
        )
        .map_err(|_| "local certificate does not match the requested node ID")?;
        let key = PrivateKeyDer::from_pem_file(dir.join("key.pem"))
            .map_err(|e| format!("cannot read identity key.pem: {e}"))?;
        let mut crls = Vec::new();
        if let Some(path) = env::var_os("RADX_CRL_FILE") {
            crls = CertificateRevocationListDer::pem_file_iter(path)
                .and_then(Iterator::collect::<std::result::Result<Vec<_>, _>>)
                .map_err(|e| format!("cannot load RADX_CRL_FILE: {e}"))?;
            if crls.is_empty() {
                return Err("no revocation lists in RADX_CRL_FILE".into());
            }
        }
        Ok(Self {
            roots,
            chain,
            key,
            crls,
        })
    }

    fn server(self) -> Result<ServerConfig> {
        let verifier = WebPkiClientVerifier::builder(Arc::new(self.roots))
            .with_crls(self.crls)
            .enforce_revocation_expiration()
            .build()?;
        let mut config = ServerConfig::builder_with_protocol_versions(&[&rustls::version::TLS13])
            .with_client_cert_verifier(verifier)
            .with_single_cert(self.chain, self.key)?;
        config.alpn_protocols = vec![ALPN.to_vec()];
        config.send_tls13_tickets = 0;
        Ok(config)
    }

    fn client(self) -> Result<ClientConfig> {
        let verifier = WebPkiServerVerifier::builder(Arc::new(self.roots))
            .with_crls(self.crls)
            .enforce_revocation_expiration()
            .build()?;
        let mut config = ClientConfig::builder_with_protocol_versions(&[&rustls::version::TLS13])
            .with_webpki_verifier(verifier)
            .with_client_auth_cert(self.chain, self.key)?;
        config.alpn_protocols = vec![ALPN.to_vec()];
        Ok(config)
    }
}

// A single absolute deadline covers partial TLS records, handshakes and frames.
struct TimedSocket {
    socket: TcpStream,
    deadline: Instant,
}

impl TimedSocket {
    fn remaining(&self) -> io::Result<Duration> {
        self.deadline
            .checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or(io::ErrorKind::TimedOut.into())
    }
}

impl Read for TimedSocket {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.socket.set_read_timeout(Some(self.remaining()?))?;
        self.socket.read(buf)
    }
}

impl Write for TimedSocket {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.socket.set_write_timeout(Some(self.remaining()?))?;
        self.socket.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.socket.flush()
    }
}

fn read_packet(input: &mut impl Read) -> Result<Packet> {
    let mut prefix = [0; 2];
    input.read_exact(&mut prefix)?;
    let len = usize::from(u16::from_be_bytes(prefix));
    if !(HEADER_LEN..=MAX_FRAME).contains(&len) {
        return Err("invalid TLS frame length".into());
    }
    let mut buf = [0; MAX_FRAME];
    input.read_exact(&mut buf[..len])?;
    Ok(Packet::decode(&buf[..len])?)
}

fn write_packet(out: &mut impl Write, packet: &Packet) -> Result<()> {
    let bytes = packet.encode()?;
    out.write_all(&u16::try_from(bytes.len())?.to_be_bytes())?;
    out.write_all(&bytes)?;
    out.flush()?;
    Ok(())
}

pub fn send(from: NonZeroU64, to: NonZeroU64, dest: SocketAddr, payload: &[u8]) -> Result<()> {
    let packet = message(from, to, payload)?;
    let config = Identity::load(from)?.client()?;
    let mut client = ClientConnection::new(Arc::new(config), node_name(to.get())?)?;
    let deadline = Instant::now() + SESSION_LIMIT;
    let socket = TcpStream::connect_timeout(&dest, SESSION_LIMIT)?;
    let mut timed = TimedSocket { socket, deadline };
    client.complete_io(&mut timed)?;
    if client.alpn_protocol() != Some(ALPN) {
        return Err("peer did not negotiate RADx".into());
    }
    let mut stream = StreamOwned::new(client, timed);
    write_packet(&mut stream, &packet)
        .map_err(|e| format!("send failed, delivery unknown: {e}"))?;
    let ack = read_packet(&mut stream)
        .map_err(|e| format!("receipt unavailable, delivery unknown: {e}"))?;
    if ack.operation != Operation::Ack
        || ack.sender != to.get()
        || ack.receiver != from.get()
        || ack.message_id != packet.message_id
        || ack.sequence != 0
        || ack.ttl != 1
        || !ack.payload.is_empty()
    {
        return Err("invalid peer receipt, delivery unknown".into());
    }
    writeln!(
        io::stdout().lock(),
        "event=acknowledged transport=tls dest={dest} id={} bytes={}",
        packet.message_id,
        payload.len()
    )?;
    Ok(())
}

fn handle(
    config: Arc<ServerConfig>,
    id: NonZeroU64,
    timed: TimedSocket,
    failures: &AtomicU64,
) -> Result<()> {
    let source = timed.socket.peer_addr()?;
    let mut stream = StreamOwned::new(ServerConnection::new(config)?, timed);
    stream.conn.complete_io(&mut stream.sock)?;
    if stream.conn.alpn_protocol() != Some(ALPN) {
        return Err("peer did not negotiate RADx".into());
    }
    let packet = read_packet(&mut stream)?;
    if packet.operation != Operation::Message
        || packet.sequence != 0
        || packet.ttl != 1
        || packet.receiver != id.get()
    {
        return Err("invalid addressed message".into());
    }
    let leaf = stream
        .conn
        .peer_certificates()
        .and_then(|chain| chain.first())
        .ok_or("missing client identity")?;
    verify_server_name(
        &ParsedCertificate::try_from(leaf)?,
        &node_name(packet.sender)?,
    )?;
    print_received(&packet, source)?;
    let receipt = Packet {
        operation: Operation::Ack,
        sender: packet.receiver,
        receiver: packet.sender,
        payload: Vec::new(),
        ..packet
    };
    if let Err(e) = write_packet(&mut stream, &receipt) {
        // Output has already been flushed. A one-shot receiver is finished
        // even when the sender disconnects before receiving its receipt.
        report_failure(failures, e.as_ref());
        return Ok(());
    }
    stream.conn.send_close_notify();
    let _ = stream.flush();
    Ok(())
}

fn report_failure(count: &AtomicU64, err: &dyn std::error::Error) {
    let n = count.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
    if n.is_power_of_two() {
        let _ = writeln!(
            io::stderr().lock(),
            "event=session_failed count={n} error={err}"
        );
    }
}

pub fn listen(id: NonZeroU64, bind: SocketAddr, once: bool) -> Result<()> {
    let config = Arc::new(Identity::load(id)?.server()?);
    let listener = TcpListener::bind(bind)?;
    {
        let mut out = io::stdout().lock();
        writeln!(
            out,
            "event=listening transport=tls security=mutual-tls node={id} bind={}",
            listener.local_addr()?
        )?;
        out.flush()?;
    }
    let failures = AtomicU64::new(0);
    if once {
        listener.set_nonblocking(true)?;
        let end = Instant::now() + Duration::from_secs(30);
        while Instant::now() < end {
            match listener.accept() {
                Ok((socket, _)) => {
                    socket.set_nonblocking(false)?;
                    let timed = TimedSocket {
                        socket,
                        deadline: end.min(Instant::now() + SESSION_LIMIT),
                    };
                    match handle(config.clone(), id, timed, &failures) {
                        Ok(()) => return Ok(()),
                        Err(e) => report_failure(&failures, e.as_ref()),
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(10))
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e.into()),
            }
        }
        return Err(io::Error::from(io::ErrorKind::TimedOut).into());
    }

    let (tx, rx) = mpsc::sync_channel::<TimedSocket>(WORKERS);
    let rx = Mutex::new(rx);
    thread::scope(|scope| -> Result<()> {
        for _ in 0..WORKERS {
            let (rx, failures, config) = (&rx, &failures, config.clone());
            scope.spawn(move || {
                loop {
                    let next = rx.lock().unwrap().recv();
                    let Ok(timed) = next else { break };
                    if let Err(e) = handle(config.clone(), id, timed, failures) {
                        report_failure(failures, e.as_ref());
                    }
                }
            });
        }
        // Dropping the last sender wakes all workers when accept fails.
        let tx = tx;
        for socket in listener.incoming() {
            let socket = match socket {
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::Interrupted
                            | io::ErrorKind::ConnectionAborted
                            | io::ErrorKind::ConnectionReset
                    ) =>
                {
                    continue;
                }
                other => other?,
            };
            tx.send(TimedSocket {
                socket,
                deadline: Instant::now() + SESSION_LIMIT,
            })?;
        }
        Ok(())
    })
}
