#![forbid(unsafe_code)]

use radx::{core::Node, protocol::VERSION, transport::udp::UdpTransport};
use std::{
    env,
    error::Error,
    io::{self, Write},
    net::SocketAddr,
    num::NonZeroU64,
    process::ExitCode,
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
const HELP: &str = "\
RADx | Radio-Assisted Decentralized Exchange

  radx start NODE [BIND]                   Listen continuously until Ctrl+C
  radx receive NODE [BIND]                  Wait up to 30 seconds for one message
  radx send FROM TO DEST TEXT               Submit one message to the UDP socket
  radx diagnostics                          Verify a two-way loopback exchange
  radx benchmark [ROUNDS]                   Time local round trips (1..10000)
  radx version
  radx help

NODE, FROM and TO are positive decimal device IDs. BIND defaults to
127.0.0.1:47821. DEST is a numeric IP:port (IPv6 uses [address]:port).
Quote text containing spaces. Maximum message size is 1152 UTF-8 bytes.
Security: experimental plaintext, unauthenticated.";

fn main() -> ExitCode {
    match run(&env::args().skip(1).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("radx: {e}");
            ExitCode::FAILURE
        }
    }
}

fn id(input: &str) -> Result<NonZeroU64> {
    input
        .parse()
        .map_err(|_| "node ID must be a nonzero decimal u64".into())
}

fn run(args: &[String]) -> Result<()> {
    let args: Vec<_> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        [] | ["help" | "-h" | "--help"] => println!("{HELP}"),
        ["version" | "-V" | "--version"] => {
            println!("RADx {} wire={VERSION}", env!("CARGO_PKG_VERSION"))
        }
        [mode @ ("receive" | "start"), node, bind @ ..] if bind.len() <= 1 => {
            let node_id = id(node)?;
            let address = bind.first().copied().unwrap_or("127.0.0.1:47821").parse()?;
            let transport = UdpTransport::bind(address)?;
            println!(
                "event=listening transport=udp security=plaintext-unauthenticated node={node_id} bind={}",
                transport.local_addr()?
            );
            io::stdout().flush()?;
            let mut node = Node::new(node_id, transport);
            let once = *mode == "receive";
            loop {
                let (packet, source) = node.receive(once.then_some(Duration::from_secs(30)))?;
                let text = match std::str::from_utf8(&packet.payload) {
                    Ok(text) => format!("{text:?}"),
                    Err(_) => format!(
                        "hex:{}",
                        packet
                            .payload
                            .iter()
                            .map(|b| format!("{b:02x}"))
                            .collect::<String>()
                    ),
                };
                println!(
                    "event=received source={source} from={} to={} id={} bytes={} payload={text}",
                    packet.sender,
                    packet.receiver,
                    packet.message_id,
                    packet.payload.len()
                );
                if once {
                    break;
                }
            }
        }
        ["send", from, to, dest, text] => {
            let (from, to) = (id(from)?, id(to)?);
            let dest: SocketAddr = dest.parse()?;
            if dest.port() == 0 || dest.ip().is_unspecified() || dest.ip().is_multicast() {
                return Err("destination must be a unicast IP and nonzero port".into());
            }
            let local = if dest.is_ipv4() {
                "0.0.0.0:0"
            } else {
                "[::]:0"
            };
            let node = Node::new(from, UdpTransport::bind(local.parse()?)?);
            let message_id = node.send(&dest, to, text.as_bytes())?;
            println!(
                "event=submitted transport=udp security=plaintext-unauthenticated dest={dest} id={message_id} bytes={}",
                text.len()
            );
        }
        ["diagnostics"] => loopback(1)?,
        ["benchmark"] => loopback(100)?,
        ["benchmark", rounds] => {
            let rounds: u32 = rounds.parse()?;
            if !(1..=10000).contains(&rounds) {
                return Err("rounds must be in 1..10000".into());
            }
            loopback(rounds)?;
        }
        _ => return Err("invalid command or arguments. Run 'radx help' for usage.".into()),
    }
    Ok(())
}

fn loopback(rounds: u32) -> Result<()> {
    let bind: SocketAddr = "127.0.0.1:0".parse()?;
    let a = UdpTransport::bind(bind)?;
    let b = UdpTransport::bind(bind)?;
    let (addr_a, addr_b) = (a.local_addr()?, b.local_addr()?);
    let (id_a, id_b) = (id("1")?, id("2")?);
    let (mut a, mut b) = (Node::new(id_a, a), Node::new(id_b, b));
    let timeout = Some(Duration::from_secs(2));
    let start = Instant::now();
    for round in 0..rounds {
        let payload = round.to_be_bytes();
        let request = a.send(&addr_b, id_b, &payload)?;
        let (received, source) = b.receive(timeout)?;
        if source != addr_a
            || received.sender != id_a.get()
            || received.message_id != request
            || received.payload != payload
        {
            return Err("loopback request mismatch".into());
        }
        let response = b.send(&source, id_a, &received.payload)?;
        let (echo, source) = a.receive(timeout)?;
        if source != addr_b
            || echo.sender != id_b.get()
            || echo.message_id != response
            || echo.payload != payload
        {
            return Err("loopback response mismatch".into());
        }
    }
    let mean_us = start.elapsed().as_secs_f64() * 1e6 / f64::from(rounds);
    println!(
        "event=loopback_verified transport=udp scope=localhost rounds={rounds} mean_round_trip_us={mean_us:.2}"
    );
    Ok(())
}
