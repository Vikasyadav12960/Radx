//! RADx wire version 1. Integers on the wire are big-endian.

use std::{error::Error, fmt};

pub const HEADER_LEN: usize = 48;
pub const MAX_FRAME: usize = 1200;
pub const MAX_PAYLOAD: usize = MAX_FRAME - HEADER_LEN;
pub const VERSION: u8 = 1;
const MAGIC: &[u8; 4] = b"RADX";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Operation {
    Hello = 1,
    Discovery,
    Handshake,
    Connect,
    Disconnect,
    Message,
    Ack,
    Nack,
    Ping,
    Pong,
    Relay,
    RouteRequest,
    RouteResponse,
    Error,
}

impl TryFrom<u8> for Operation {
    type Error = WireError;

    fn try_from(value: u8) -> Result<Self, WireError> {
        use Operation::*;
        const OPS: [Operation; 14] = [
            Hello,
            Discovery,
            Handshake,
            Connect,
            Disconnect,
            Message,
            Ack,
            Nack,
            Ping,
            Pong,
            Relay,
            RouteRequest,
            RouteResponse,
            Error,
        ];
        value
            .checked_sub(1)
            .and_then(|i| OPS.get(usize::from(i)).copied())
            .ok_or(WireError("unknown operation"))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WireError(&'static str);

impl fmt::Display for WireError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}

impl Error for WireError {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Packet {
    pub operation: Operation,
    pub sender: u64,
    pub receiver: u64,
    pub message_id: u64,
    pub sequence: u32,
    pub timestamp_ms: u64,
    pub ttl: u8,
    pub payload: Vec<u8>,
}

impl Packet {
    fn validate(&self) -> Result<(), WireError> {
        if self.sender == 0 || self.receiver == 0 || self.message_id == 0 {
            return Err(WireError("zero identifier"));
        }
        if self.ttl == 0 {
            return Err(WireError("expired hop limit"));
        }
        if self.payload.len() > MAX_PAYLOAD {
            return Err(WireError("oversized payload"));
        }
        if self.operation == Operation::Message && self.payload.is_empty() {
            return Err(WireError("empty message"));
        }
        Ok(())
    }

    pub fn encode(&self) -> Result<Vec<u8>, WireError> {
        self.validate()?;
        let mut bytes = Vec::with_capacity(HEADER_LEN + self.payload.len());
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(&[VERSION, self.operation as u8, 0, 0]);
        bytes.extend_from_slice(&self.sender.to_be_bytes());
        bytes.extend_from_slice(&self.receiver.to_be_bytes());
        bytes.extend_from_slice(&self.message_id.to_be_bytes());
        bytes.extend_from_slice(&self.sequence.to_be_bytes());
        bytes.extend_from_slice(&self.timestamp_ms.to_be_bytes());
        bytes.extend_from_slice(&[self.ttl, 0]); // authentication trailer length
        bytes.extend_from_slice(&(self.payload.len() as u16).to_be_bytes());
        bytes.extend_from_slice(&self.payload);
        Ok(bytes)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, WireError> {
        let (header, payload) = bytes
            .split_at_checked(HEADER_LEN)
            .ok_or(WireError("truncated header"))?;
        if &header[..4] != MAGIC || header[4] != VERSION {
            return Err(WireError("unknown magic or protocol version"));
        }
        let operation = Operation::try_from(header[5])?;
        if header[6..8] != [0, 0] || header[45] != 0 {
            return Err(WireError("unsupported flags or authentication metadata"));
        }
        let length = u16::from_be_bytes([header[46], header[47]]);
        if payload.len() != usize::from(length) || payload.len() > MAX_PAYLOAD {
            return Err(WireError("invalid payload length"));
        }
        // Each fixed-width field lies inside the checked 48-byte header.
        let packet = Self {
            operation,
            sender: u64::from_be_bytes(header[8..16].try_into().unwrap()),
            receiver: u64::from_be_bytes(header[16..24].try_into().unwrap()),
            message_id: u64::from_be_bytes(header[24..32].try_into().unwrap()),
            sequence: u32::from_be_bytes(header[32..36].try_into().unwrap()),
            timestamp_ms: u64::from_be_bytes(header[36..44].try_into().unwrap()),
            ttl: header[44],
            payload: payload.to_vec(),
        };
        packet.validate()?;
        Ok(packet)
    }
}
