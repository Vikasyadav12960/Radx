//! A frame-oriented transport. Each implementation owns its addressing scheme.
pub mod udp;

use std::{io, time::Duration};

pub trait Transport {
    type Address;
    fn transmit(&self, to: &Self::Address, frame: &[u8]) -> io::Result<()>;
    /// Read one whole frame. InvalidData denotes an oversized frame to discard.
    fn receive(&mut self, timeout: Option<Duration>) -> io::Result<(Vec<u8>, Self::Address)>;
}
