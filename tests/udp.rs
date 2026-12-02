use radx::{
    protocol::MAX_FRAME,
    transport::{Transport, udp::UdpTransport},
};
use std::{io, net::UdpSocket, time::Duration};

#[test]
fn exchange_frames_in_both_directions() {
    let bind = "127.0.0.1:0".parse().unwrap();
    let mut a = UdpTransport::bind(bind).unwrap();
    let mut b = UdpTransport::bind(bind).unwrap();
    let timeout = Some(Duration::from_secs(2));
    a.transmit(&b.local_addr().unwrap(), &[0x5a; MAX_FRAME])
        .unwrap();
    let (frame, source) = b.receive(timeout).unwrap();
    assert_eq!(frame, [0x5a; MAX_FRAME]);
    assert_eq!(source, a.local_addr().unwrap());
    b.transmit(&source, b"return").unwrap();
    assert_eq!(
        a.receive(timeout).unwrap(),
        (b"return".to_vec(), b.local_addr().unwrap())
    );
}

#[test]
fn discards_oversized_datagrams_and_times_out() {
    let mut transport = UdpTransport::bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
    let dest = transport.local_addr().unwrap();
    for n in [MAX_FRAME + 1, MAX_FRAME + 20] {
        sender.send_to(&vec![0; n], dest).unwrap();
        assert_eq!(
            transport
                .receive(Some(Duration::from_secs(2)))
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidData
        );
    }
    assert!(matches!(
        transport
            .receive(Some(Duration::from_millis(30)))
            .unwrap_err()
            .kind(),
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
    ));
}
