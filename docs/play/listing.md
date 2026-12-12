# Play Store listing

Draft copy for the RADX app. The app is not built, so this is not publishable
yet. Replace every `[placeholder]` before submitting, and do not publish until
the cases in [the device test plan](../device-test.md) pass on real phones.

Text in the quote blocks is copy to publish. Text outside them is instruction.
The store copy is in the present tense because it describes the shipped app.
Do not publish it before the build matches every statement, in particular the
receipt and encryption behaviour.

## App name

Limit is 30 characters.

> RADX Campus Notices

19 characters.

## Short description

Limit is 80 characters.

> Offline campus notices, phone to phone. No internet, no account needed.

71 characters.

## Full description

Around 500 words. No claims about performance or coverage.

> RADX sends short campus announcements from one Android phone to other
> Android phones nearby. There is no server and no internet connection. The
> organiser's phone broadcasts the notice directly, and each student phone that
> receives it can confirm delivery back to the organiser.
>
> **What it does**
>
> An organiser writes a short notice — a room change, a cancelled lecture, a
> lost item, a shift swap — and posts it. The app signs the notice on the
> organiser's phone. Students within range receive it over Google Nearby
> Connections, which uses Bluetooth and Wi-Fi between devices. The organiser
> sees a receipt for each phone that received the notice, so "sent" and
> "delivered" are different states.
>
> Students can reply to a notice. Replies are encrypted and readable only by
> the organiser who posted it. Other phones nearby cannot read them.
>
> To join an organiser's group, a student scans a QR code shown on the
> organiser's phone once. The scan is how the student's phone learns to trust
> that organiser's signed notices. A phone that has not scanned the code can
> still install the app, but its notices are not treated as official.
>
> **When there is no internet**
>
> RADX is built for the case where the campus Wi-Fi is down, the mobile network
> is congested, or the room has no signal at all. It does not fall back to a
> server and does not need one. Everything happens between the phones in the
> room.
>
> This also sets the limits. A phone that is out of range does not receive the
> notice, and the notice is not filled in later. Range depends on the phones,
> the building and how many people are between them. A notice is not a
> guarantee that everyone has seen it: if that matters, check the receipt list.
>
> **Requirements**
>
> - Two or more Android phones within a few metres.
> - Google Play Services, up to date. Nearby Connections is part of Play
>   Services, so RADX does not work on a phone without it, including most
>   phones without the Play Store.
> - Bluetooth and Wi-Fi switched on. No connection to a network is needed, and
>   no mobile data is used.
> - The permissions the app asks for, granted. These cover nearby devices and
>   location, which Android requires for short-range discovery.
>
> **Privacy**
>
> Notices, replies and the organisers you have scanned are stored on your
> phone. Nothing is uploaded, because there is nowhere to upload it. Your
> phone's nearby identifier is shared with devices in range so they can find
> each other. It is not sent anywhere else. The privacy policy lists
> everything the app keeps.
>
> **Project status**
>
> RADX is a student project, version [version]. It is not an emergency
> alerting system. Do not rely on it as the only way a safety-critical notice
> is sent.
>
> Support: [support email]

Count the body when the placeholders are filled; the target is 450 to 520
words. Cut the "Project status" section first if it runs long, but keep the
emergency line.

## Category and tags

- **Category:** Education.
- **Alternative:** Communication, if the store team prefers a messaging
  category. Education fits the campus use better.
- **Tags:** campus, announcements, offline, nearby, student.
- **Content rating:** complete the questionnaire. Expect no user-generated
  content that is shared beyond the room, but replies are user-written, so
  check the questionnaire rather than assuming.
- **Ads:** none.
- **In-app purchases:** none.

## Contact details

Replace all of these before submitting.

| Field | Value |
|---|---|
| Developer name | `[developer or team name]` |
| Contact email | `[support email]` |
| Contact phone | `[optional phone]` |
| Website | `[project page or repository]` |
| Privacy policy URL | `[public URL]` |

The privacy policy must be reachable at a public URL, even though the app
itself never goes online.

## Privacy policy skeleton

This is a starting point, not legal advice. Have someone review it before
publication, and make it match what the app actually does. If the app changes,
change the policy.

> **RADX privacy policy**
>
> Last updated: [date]
>
> RADX is an offline app for sending short announcements between Android
> phones nearby. This policy explains what the app keeps and what it does not.
>
> **What is stored on your phone**
>
> - Notices you receive, and notices you post as an organiser.
> - Replies you write, and replies to your notices if you are the organiser.
> - The organiser signing keys you added by scanning a QR code.
> - Delivery records on the organiser's phone, so the organiser can see which
>   phones received a notice.
> - A local identifier for this installation, used to address messages.
>
> This information stays in the app's private storage on your phone. You can
> delete it by clearing the app's data or uninstalling RADX.
>
> **What is not collected**
>
> RADX does not upload notices, replies, identifiers or usage data to us or to
> any server. There is no account, no sign-in and no analytics service. The app
> does not work over the internet at all.
>
> **Nearby devices**
>
> To deliver a message, RADX exchanges nearby device identifiers with phones
> in range. This is how one phone finds another and how a receipt gets back to
> the organiser. Those identifiers are visible to nearby devices while the app
> is open and are not sent anywhere else.
>
> **Permissions**
>
> - Nearby devices and location: required by Android to discover phones over
>   Bluetooth and Wi-Fi. Location permission is used for discovery, not to
>   record your position.
> - Notifications: optional, to show a new notice.
>
> **Google Play Services**
>
> Nearby Connections is provided by Google Play Services. Google's own privacy
> policy covers any data that Google Play Services collects. This policy
> covers only what RADX itself stores and shares.
>
> **Children**
>
> RADX is intended for university and college use. It is not directed at
> children under 13. [Confirm this against your store listing and local law.]
>
> **Changes**
>
> If this policy changes, the new version will be posted at [privacy policy
> URL] with a new date.
>
> **Contact**
>
> Questions: [support email], [developer name and address].

## Checks before submission

- Name and short description are inside the character limits above, counted
  after any edits.
- No exclamation marks, no unverified performance claims, no "works
  everywhere".
- The Play Services limitation is stated in the full description, not buried.
- The privacy policy URL loads without a login.
- The emergency disclaimer is present.
- Screenshots are from a real build. Do not use mock-ups.
