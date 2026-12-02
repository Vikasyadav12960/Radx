use radx::protocol::{HEADER_LEN, MAX_PAYLOAD, Operation, Packet};

// Independent wire fixture, with a distinct octet at every multibyte offset.
const FIXTURE: &[u8] = &[
    82, 65, 68, 88, 1, 6, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 1, 0, 0, 2, 104, 105,
];

#[test]
fn matches_wire_fixture() {
    let p = Packet {
        operation: Operation::Message,
        sender: 0x0102030405060708,
        receiver: 0x090a0b0c0d0e0f10,
        message_id: 0x1112131415161718,
        sequence: 0x191a1b1c,
        timestamp_ms: 0x1d1e1f2021222324,
        ttl: 1,
        payload: b"hi".to_vec(),
    };
    assert_eq!(p.encode().unwrap(), FIXTURE);
    assert_eq!(Packet::decode(FIXTURE).unwrap(), p);
}

#[test]
fn rejects_truncation_trailing_bytes_and_invalid_fields() {
    for end in 0..FIXTURE.len() {
        assert!(Packet::decode(&FIXTURE[..end]).is_err());
    }
    let mut extra = FIXTURE.to_vec();
    extra.push(0);
    assert!(Packet::decode(&extra).is_err());
    for (offset, bad) in [
        (0, 0),
        (4, 2),
        (5, 0),
        (5, 15),
        (6, 1),
        (7, 1),
        (44, 0),
        (45, 1),
        (46, 1),
        (47, 0),
    ] {
        let mut mutated = FIXTURE.to_vec();
        mutated[offset] = bad;
        assert!(Packet::decode(&mutated).is_err(), "offset {offset}");
    }
    for start in [8, 16, 24] {
        let mut mutated = FIXTURE.to_vec();
        mutated[start..start + 8].fill(0);
        assert!(Packet::decode(&mutated).is_err());
    }
}

#[test]
fn enforces_payload_limits_and_round_trips_all_opcodes() {
    let mut p = Packet::decode(FIXTURE).unwrap();
    p.payload = vec![0xff; MAX_PAYLOAD];
    for code in 1..=14 {
        p.operation = Operation::try_from(code).unwrap();
        let bytes = p.encode().unwrap();
        assert_eq!(bytes[5], code);
        assert_eq!(Packet::decode(&bytes).unwrap(), p);
    }
    let mut oversized = p.encode().unwrap();
    oversized.push(0);
    oversized[46..48].copy_from_slice(&((MAX_PAYLOAD + 1) as u16).to_be_bytes());
    assert!(Packet::decode(&oversized).is_err());
    p.payload.push(0);
    assert!(p.encode().is_err());
    p.payload.clear();
    p.operation = Operation::Ping;
    assert_eq!(p.encode().unwrap().len(), HEADER_LEN);
    p.operation = Operation::Message;
    assert!(p.encode().is_err());
}

#[test]
fn fuzz_single_byte_mutations() {
    for at in 0..FIXTURE.len() {
        for byte in u8::MIN..=u8::MAX {
            let mut input = FIXTURE.to_vec();
            input[at] = byte;
            if let Ok(decoded) = Packet::decode(&input) {
                assert_eq!(decoded.encode().unwrap(), input);
            }
        }
    }
}
