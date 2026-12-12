use std::{
    io::{BufRead, BufReader, Read},
    process::{Command, Stdio},
};

fn radx() -> Command {
    Command::new(env!("CARGO_BIN_EXE_radx"))
}

#[test]
fn independent_processes_exchange_a_message() {
    let mut receiver = radx()
        .args(["receive", "23", "127.0.0.1:0"])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut output = BufReader::new(receiver.stdout.take().unwrap());
    let mut ready = String::new();
    output.read_line(&mut ready).unwrap();
    let (_, dest) = ready.trim().rsplit_once(" bind=").unwrap();
    let sent = radx()
        .args(["send", "17", "23", dest, "offline radio"])
        .output()
        .unwrap();
    assert!(sent.status.success(), "{:?}", sent.stderr);
    let sent = String::from_utf8(sent.stdout).unwrap();
    let token = sent
        .split_whitespace()
        .find(|s| s.starts_with("id="))
        .unwrap();
    let mut message = String::new();
    output.read_to_string(&mut message).unwrap();
    assert!(receiver.wait().unwrap().success());
    assert!(message.contains("from=17 to=23"));
    assert!(message.split_whitespace().any(|s| s == token));
    assert!(message.contains("payload=\"offline radio\""));
}

#[test]
fn diagnostics_and_argument_handling() {
    let diag = radx().arg("diagnostics").output().unwrap();
    assert!(diag.status.success(), "{:?}", diag.stderr);
    assert!(
        String::from_utf8(diag.stdout)
            .unwrap()
            .contains("scope=localhost rounds=1")
    );
    for args in [
        &["benchmark", "0"][..],
        &["send"],
        &["receive", "0"],
        &["version", "extra"],
    ] {
        assert!(!radx().args(args).output().unwrap().status.success());
    }
}

#[test]
fn remote_udp_and_unconfigured_tls_fail_closed() {
    for args in [
        &["start", "23", "0.0.0.0:0"][..],
        &["send", "17", "23", "192.0.2.42:47821", "secret"],
        &["secure", "receive", "23", "127.0.0.1:0"],
        &["secure", "send", "17", "23", "127.0.0.1:47821", "secret"],
    ] {
        let result = radx()
            .args(args)
            .env_remove("RADX_IDENTITY_DIR")
            .output()
            .unwrap();
        assert!(!result.status.success());
        assert!(result.stdout.is_empty());
        let err = String::from_utf8(result.stderr).unwrap();
        let expected = if args[0] == "secure" {
            "RADX_IDENTITY_DIR"
        } else {
            "radx secure"
        };
        assert!(err.contains(expected), "{err}");
    }
}
