use std::{
    io,
    net::{SocketAddr, UdpSocket},
    time::Duration,
};

use super::Transport;
use crate::protocol::MAX_FRAME;

pub struct UdpTransport {
    socket: UdpSocket,
}

impl UdpTransport {
    pub fn bind(address: SocketAddr) -> io::Result<Self> {
        Ok(Self {
            socket: UdpSocket::bind(address)?,
        })
    }

    pub fn local_addr(&self) -> io::Result<SocketAddr> {
        self.socket.local_addr()
    }
}

impl Transport for UdpTransport {
    type Address = SocketAddr;

    fn transmit(&self, to: &SocketAddr, frame: &[u8]) -> io::Result<()> {
        if frame.len() > MAX_FRAME {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "oversized frame",
            ));
        }
        if self.socket.send_to(frame, to)? != frame.len() {
            return Err(io::Error::new(io::ErrorKind::WriteZero, "partial UDP send"));
        }
        Ok(())
    }

    fn receive(&mut self, timeout: Option<Duration>) -> io::Result<(Vec<u8>, SocketAddr)> {
        self.socket.set_read_timeout(timeout)?;
        // One extra byte distinguishes a truncated datagram on platforms that
        // return the bytes copied. Winsock instead reports WSAEMSGSIZE (10040).
        let mut frame = [0; MAX_FRAME + 1];
        let oversized = || io::Error::new(io::ErrorKind::InvalidData, "oversized UDP datagram");
        let (size, source) = match self.socket.recv_from(&mut frame) {
            #[cfg(windows)]
            Err(e) if e.raw_os_error() == Some(10040) => return Err(oversized()),
            result => result?,
        };
        if size > MAX_FRAME {
            return Err(oversized());
        }
        Ok((frame[..size].to_vec(), source))
    }
}
