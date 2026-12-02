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
