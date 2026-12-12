use crate::{
    protocol::{Operation, Packet},
    transport::Transport,
};
use std::{
    collections::VecDeque,
    hash::{BuildHasher, RandomState},
    io,
    num::NonZeroU64,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub struct Node<T> {
    id: NonZeroU64,
    transport: T,
    recent: VecDeque<(u64, u64)>,
}

impl<T: Transport> Node<T> {
    pub fn new(id: NonZeroU64, transport: T) -> Self {
        Self {
            id,
            transport,
            recent: VecDeque::new(),
        }
    }

    /// Success means local submission. UDP provides no receipt from the peer.
    pub fn send(&self, to: &T::Address, receiver: NonZeroU64, payload: &[u8]) -> io::Result<u64> {
        let packet = message(self.id, receiver, payload)?;
        let frame = packet
            .encode()
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
        self.transport.transmit(to, &frame)?;
        Ok(packet.message_id)
    }

    /// Wait for an addressed MESSAGE, applying one deadline across discarded frames.
    pub fn receive(&mut self, timeout: Option<Duration>) -> io::Result<(Packet, T::Address)> {
        let start = Instant::now();
        loop {
            let remaining = match timeout {
                Some(limit) => {
                    let left = limit.saturating_sub(start.elapsed());
                    if left.is_zero() {
                        return Err(io::Error::from(io::ErrorKind::TimedOut));
                    }
                    Some(left)
                }
                None => None,
            };
            let (bytes, source) = match self.transport.receive(remaining) {
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::InvalidData | io::ErrorKind::Interrupted
                    ) =>
                {
                    continue;
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock && timeout.is_some() => {
                    return Err(io::Error::from(io::ErrorKind::TimedOut));
                }
                result => result?,
            };
            let Ok(packet) = Packet::decode(&bytes) else {
                continue;
            };
            if packet.receiver != self.id.get()
                || packet.operation != Operation::Message
                || packet.sequence != 0
            {
                continue;
            }
            let key = (packet.sender, packet.message_id);
            if self.recent.contains(&key) {
                continue;
            }
            if self.recent.len() == 256 {
                self.recent.pop_front();
            }
            self.recent.push_back(key);
            return Ok((packet, source));
        }
    }
}

/// Construct a single addressed message for either transport profile.
pub fn message(sender: NonZeroU64, receiver: NonZeroU64, payload: &[u8]) -> io::Result<Packet> {
    if !(1..=crate::protocol::MAX_PAYLOAD).contains(&payload.len()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "message must contain 1..1152 bytes",
        ));
    }
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?;
    Ok(Packet {
        operation: Operation::Message,
        sender: sender.get(),
        receiver: receiver.get(),
        message_id: RandomState::new()
            .hash_one((sender, elapsed, std::process::id()))
            .max(1),
        sequence: 0,
        timestamp_ms: elapsed.as_millis().try_into().map_err(io::Error::other)?,
        ttl: 1,
        payload: payload.to_vec(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Inbox(VecDeque<Vec<u8>>);
    impl Transport for Inbox {
        type Address = ();
        fn transmit(&self, _: &(), _: &[u8]) -> io::Result<()> {
            unreachable!()
        }
        fn receive(&mut self, _: Option<Duration>) -> io::Result<(Vec<u8>, ())> {
            self.0
                .pop_front()
                .map(|frame| (frame, ()))
                .ok_or(io::ErrorKind::TimedOut.into())
        }
    }

    #[test]
    fn filters_without_poisoning_duplicate_history() {
        let mut packet = Packet {
            operation: Operation::Message,
            sender: 2,
            receiver: 3,
            message_id: 42,
            sequence: 0,
            timestamp_ms: 0,
            ttl: 1,
            payload: vec![0xff],
        };
        let mut frames = VecDeque::from([vec![], packet.encode().unwrap()]);
        packet.receiver = 1;
        packet.operation = Operation::Relay;
        frames.push_back(packet.encode().unwrap());
        packet.operation = Operation::Message;
        packet.sequence = 1;
        frames.push_back(packet.encode().unwrap());
        packet.sequence = 0;
        frames.extend([packet.encode().unwrap(), packet.encode().unwrap()]);
        packet.message_id += 1;
        frames.push_back(packet.encode().unwrap());
        let mut node = Node::new(NonZeroU64::MIN, Inbox(frames));
        assert_eq!(node.receive(None).unwrap().0.message_id, 42);
        assert_eq!(node.receive(None).unwrap().0.message_id, 43);
        assert_eq!(
            node.receive(None).unwrap_err().kind(),
            io::ErrorKind::TimedOut
        );
    }
}
