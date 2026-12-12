# Device test plan

RADX has not been built yet. This is the plan for the first pass on physical
phones, not a record of one. Every case below starts untested. An emulator
cannot discover peers over Nearby Connections, so nothing here can run on one.

"Expected" describes the behaviour the build must show. If the build does
something else, either the build is wrong or the design changed. Write down
which, and do not quietly edit the expected result.

## Before you start

- Three Android phones. Two will do for most cases; cases 2, 5, 7, 8, 11 and 12
  need three.
- The same build on every phone. Write down the version and commit hash.
- Google Play Services installed and up to date. Nearby Connections is part of
  Play Services, so a phone without it is not a test device.
- Phones charged above 50 per cent. Do not charge during case 9.
- Record the phone model, Android version and battery saver state for each
  phone. Keep battery saver off unless a case says otherwise.
- Grant the permissions the app asks for. Write down the prompts and what you
  granted. Android versions differ here.
- A stopwatch, or a second phone to film both screens. The app's own timestamps
  are better if it shows them.
- A record sheet, one row per notice per phone. A template is at the end.

Run the cases in order. Cases 2 to 12 reuse the paired set from case 1, so
repeat case 1 after any reinstall.

## Timing

Record two times for each notice on each phone:

- **Post time**: when the organiser taps Send, read from the organiser's clock.
- **Receipt time**: when the organiser's phone shows the receipt for that
  phone, also read from the organiser's clock.

Both stamps come from the same clock, so drift between phones does not matter.
Do not compute latency from a student's clock. Use it only to compare what the
two screens show.

Latency is receipt time minus post time, in seconds. Record one value per
phone, including timeouts. Write `timeout`, not `0`.

Median: sort the values, take the middle one. With an even count, take the mean
of the two middle values. Report the count next to the median. A median over
three phones from one notice is weak evidence; say how many notices it covers.

If the app shows no times, film both screens with one camera and read the
frames, or start a stopwatch at the tap and stop it at the receipt. Write down
which method you used, because the error differs.

## Case 1 — Clean pair discovery with no internet

**Setup.** Phones A and B, no other RADX phones in range. Mobile data off on
both. Wi-Fi on but not associated with any network: forget saved campus
networks or turn off auto-join. Bluetooth on.

**Steps.**

1. Confirm neither phone has working internet. Open a browser on each; it
   should fail to load.
2. Open RADX on B, then on A.
3. Open the organiser screen on A and the join screen on B. Do not scan
   anything yet.
4. Wait up to 60 seconds and watch for the other phone in each list.
5. On A, show the QR code. Scan it with B.
6. Confirm both phones now show the other as trusted, or with whatever label
   the app uses.
7. Lock and unlock both screens. Then force-stop and reopen RADX on B. Confirm
   the peer is still listed as trusted.

**Expected.** Discovery happens before the scan: each phone lists the other
within 60 seconds with no QR step and no internet. The scan then completes and
each phone shows the other as trusted. No step asks for an internet connection.
There is no "no connection" error. The pair survives the screen going off and
on, and the trusted state survives a restart of the app.

Then repeat once with the Wi-Fi radio fully off, and record whether discovery
still works. Bluetooth-only discovery is slower; note the difference.

**Record.** Seconds to discovery, seconds from scan to trusted, the exact label
each phone uses, any error text, the browser result, radio state on each phone.

[ ] Pass [ ] Fail  Notes:

## Case 2 — One notice reaches two phones

**Setup.** A is the organiser. B and C have both scanned A's QR code. All three
phones are in one room, one to three metres apart.

**Steps.**

1. On A, compose `Test 1 <date> <time>` and post it.
2. Note the post time.
3. Watch B and C.
4. Wait for a receipt from each on A.
5. Open the notice on B and on C and compare text and notice ID.

**Expected.** B and C show the notice within a few seconds, with identical text
and the same notice ID. A shows exactly one receipt per phone. No phone shows a
duplicate. A does not show a receipt before the notice appears on that phone.
A receipt means the notice reached the student's app, not that anyone read it.

**Record.** Post time, receipt time per phone, latency, notice ID, any text
difference, whether arrival on screen matched the receipt.

[ ] Pass [ ] Fail  Notes:

## Case 3 — Phone out of range, then back

**Setup.** As case 2. B stays near A. C moves at least 30 metres away and
behind two walls, or leaves the building. Confirm C's app no longer lists A.

**Steps.**

1. Post notice N1 while C is away.
2. Confirm B has it and C does not, after 60 seconds.
3. Read A's receipt list for C.
4. Bring C back into the room.
5. Wait two minutes.
6. Post notice N2.

**Expected.** C never shows N1, including later. A shows no receipt for C for
N1, and shows C as not delivered or pending. On return, C receives N2 and A
gets its receipt. The app does not silently fill in the gap.

**Record.** Whether N1 appeared late on C, what A showed for C, seconds from
C's return to N2's receipt, whether C needed reopening.

[ ] Pass [ ] Fail  Notes:

## Case 4 — App killed mid-send

**Setup.** A and B paired, one to three metres apart.

**Steps.**

1. Post a notice on A. As soon as a sending state appears, force-stop RADX
   from Settings > Apps > RADX > Force stop. Swiping the app away may not kill
   the process, so use Force stop.
2. Reopen A.
3. Check B.
4. Repeat up to five times. The window is short, so note how many runs actually
   landed mid-send.

**Expected.** B shows either the complete notice or nothing. Never a partial or
garbled notice. A does not claim a receipt it did not receive. After reopening,
A is usable without clearing data, and a fresh post delivers normally.

**Record.** Number of runs, what B showed after each, what A showed after
reopening (sent, failed or unknown), any duplicate caused by the interrupted
attempt.

[ ] Pass [ ] Fail  Notes:

If you never hit the sending window in five runs, mark this case untested. Do
not mark it pass.

## Case 5 — Duplicate notice

**Setup.** A, B and C paired, all in range.

**Steps.**

1. Post `Dup test` once. Wait for both receipts.
2. Post the identical text again.
3. On B, count the entries and read both notice IDs.
4. If the app has a resend control, resend the first notice and count again. If
   it has none, write `no resend control` and skip to the record.

**Expected.** Two separate posts of the same text produce two entries with
different notice IDs. A resend of the same notice, with the same ID, produces
one entry, not two. Neither phone drops a genuinely new notice as a duplicate.

**Record.** Entry count, notice IDs, which entries are marked duplicate, what
the resend did.

[ ] Pass [ ] Fail  Notes:

If there is no resend path, the resend half is untested. Record that rather
than passing it on the strength of the two-post half.

## Case 6 — Notice from a phone that never scanned the QR

**Setup.** A is the organiser and B has scanned A's QR code. D has RADX
installed, has not scanned A's code, and B has not scanned D's code. B does not
trust D as an organiser.

**Steps.**

1. On D, open the organiser screen and post `Unverified test`.
2. Watch B.
3. Check whether D shows a receipt from B.
4. Open anything B received from D.

**Expected.** B does not present D's notice as an official notice. It is either
rejected or shown in a clearly separate unverified state. It never appears as
if A sent it. D gets no receipt from B. No phone crashes.

**Record.** The exact wording on B and D, whether a receipt appeared, whether
the entry could be mistaken for an official notice.

[ ] Pass [ ] Fail  Notes:

## Case 7 — Student reply visible only to the organiser

**Setup.** A, B and C paired. B and C have both received a notice.

**Steps.**

1. On B, reply to the notice with `Reply from B <time>`.
2. Open A.
3. Open C.

**Expected.** A shows B's reply attached to the notice, attributed to B, and
can tell it apart from replies by C. C does not show B's reply in any list,
notice thread or notification.

**Record.** Where the reply appeared on A, how it was attributed, what C showed
including notifications, seconds from sending to appearing on A.

[ ] Pass [ ] Fail  Notes:

## Case 8 — Third phone cannot read the reply

**Setup.** Same as case 7, after B's reply exists on A. C is in range with the
app open.

**Steps.**

1. On C, look through every screen that lists notices, devices, activity or
   logs.
2. Check C's notifications.
3. If the app writes to shared storage or has an export, check it.
4. If a debug build is available, inspect C's app database for the reply text.
5. Try to make C act as B: post a reply while B's phone is closed.

**Expected.** B's reply text appears nowhere on C: not in the interface, not in
notifications, not in exports, not in the database. C cannot post a reply
attributed to B. A receives nothing from C that claims to be B.

**Record.** Every place checked, what was found, whether a debug build was
used, which checks you could not run.

[ ] Pass [ ] Fail  Notes:

A radio capture needs root or a sniffer and is out of scope here. If you only
checked the interface, say so; that is a partial check.

## Case 9 — Battery over 15 idle minutes

**Setup.** A and B paired. Agree the budget before the run, for example no more
than two percentage points per phone per 15 minutes above a closed-app control.
Write the agreed figure down first.

**Steps.**

1. Record start charge and time on both phones.
2. Force-stop RADX on both.
3. Leave both idle for 15 minutes, screen off.
4. Record end charge and the per-app figure from the battery screen.
5. Open RADX on both, pair, and leave it in the foreground with the screen off
   for 15 minutes.
6. Record again.

**Expected.** Measured drain is inside the agreed budget on both phones. The
app-open delta is compared with the control delta, not with zero. Record the
number whether it passes or fails.

**Record.** Start and end charge, control delta, app-open delta, phone model,
Android version, screenshot of the battery screen.

[ ] Pass [ ] Fail  Notes:

## Case 10 — Bluetooth off at launch

**Setup.** Bluetooth off on A. B paired previously and in range.

**Steps.**

1. Launch A.
2. Read the screen before touching anything.
3. Turn Bluetooth on from the app's prompt if there is one, then return.
4. Post a notice.

**Expected.** A explains that Bluetooth is needed and offers a way to reach the
setting. No crash, no endless spinner, no silently empty list. When Bluetooth
returns, discovery resumes without a restart and the post delivers.

**Record.** Exact wording, whether the app opened the system setting, seconds to
recovery, whether a restart was needed.

[ ] Pass [ ] Fail  Notes:

## Case 11 — Airplane mode mid-session

**Setup.** A, B and C paired. One notice already delivered to both students.

**Steps.**

1. Note the receipt state on A.
2. On A, turn on airplane mode. This usually drops Bluetooth and Wi-Fi too;
   record what actually happened and whether the app turns them back on.
3. Wait two minutes.
4. Post a notice while offline, if the app allows it, and note what happens.
5. Turn airplane mode off.
6. Wait two minutes.
7. Post another notice.

**Expected.** No crash. Notices already received stay readable on B and C. A
does not show a receipt for the offline post; it shows failed, pending or
unknown. After recovery the next notice delivers, and no earlier notice is
duplicated.

**Record.** What the app did when the radios dropped, what it showed for the
offline post, seconds to recovery, duplicate count.

[ ] Pass [ ] Fail  Notes:

## Case 12 — Crowding, three phones only

**Setup.** A, B and C. Three phones cannot test 20. Say that in the report
before you start.

**Steps.**

1. Post 20 notices from A, one every two seconds, each 20 to 200 bytes and
   uniquely numbered.
2. Record latency per notice per phone, plus losses and duplicates.
3. Then have A, B and C post at the same moment, three times.

**Expected.** Delivery ratio and latency are recorded. The run does not hang or
crash. No claim is made about 20 phones.

**Record.** Submitted, received and duplicate counts per phone, median latency,
worst latency, timeouts.

[ ] Pass [ ] Fail  Notes:

Mark this result "three-phone load only". The 20-phone case is untested until a
class set is available. Do not extrapolate: radio contention, discovery traffic
and connection limits do not scale linearly from three.

## Record sheet

Copy this per session.

| Case | Notice ID | Phone | Post time | Receipt time | Latency (s) | Result | Notes |
|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |

## What these results do not prove

- A pass on three phones is not evidence for a lecture theatre, a basement or a
  building with thick walls. Range and load need their own numbers.
- Battery figures from one phone model do not transfer to another.
- Nothing here replaces a security review of the signing and reply
  encryption. Case 8 checks what another phone can see, not whether the
  cryptography is sound.
