# Getting Started with Conductor

Welcome! Conductor is a free, private tool for coordinating groups of people using their phones. This guide will walk you through everything, step by step.

---

## How do I…?

Short answers. Button names are written exactly as they appear in the app.

**If you are running an event:** [make one](#how-do-i-make-an-event) · [change the time](#how-do-i-change-the-time) · [send it](#how-do-i-send-it-to-people) · [no signal](#how-do-i-send-it-to-someone-with-no-signal) · [computer to phone](#how-do-i-move-it-from-my-computer-to-my-phone) · [record my voice](#how-do-i-record-my-own-voice) · [other voices and sounds](#how-do-i-use-someone-elses-voice-or-a-sound-effect) · [repeat it](#how-do-i-make-it-repeat) · [speaker plays clips](#how-do-i-make-a-speaker-play-clips-while-people-act) · [password](#how-do-i-put-a-password-on-it) · [several scripts](#several-scripts-one-event) · [lost key](#lost-your-event-key) · [privacy](#is-my-event-private)

**If you are joining one:** [join](#how-do-i-join-an-event) · [whose code is it?](#is-this-really-my-organizers-code) · [Home Screen](#how-do-i-put-conductor-on-my-home-screen) · [rehearse](#how-do-i-rehearse) · [arrive late](#what-if-i-arrive-late) · [locked phone](#what-if-my-phone-is-locked) · [no sound](#why-is-there-no-sound) · [small text](#how-do-i-make-the-text-bigger)

### How do I make an event?

Tap **Create New Event** on the home screen.

1. Fill in **Event Title** and **Start Date & Time**. Tap **Next: Timeline**.
2. Tap **+ Add Action**. Set the time, type the words, tap **Save**. Do this for each step.
3. Tap **Next: Review & Share**.

More in [Creating Events](#creating-events).

### How do I change the time?

On the device where you made it, find it under **My Drafts** on the home screen and tap **Load**. Change **Start Date & Time**, tap **Next: Timeline**, then **Next: Review & Share**.

Then **send it again**. A link or code you already sent keeps the old time.

You cannot edit an event someone else sent you. Ask them for a new one. If they sent it as a text file, you can change its `Start:` line and load it again.

### How do I send it to people?

On the **Review & Share** screen:

- **Share QR Code** — people nearby scan it.
- **Copy Shareable Link** — paste it into a message.
- **Copy Event Code** — the same event as a string starting `v1`.
- **Share via...** — your phone's share menu (only shown where the browser supports it).
- **Share as File** — one HTML file with the app and the event inside. Opening such files is not yet confirmed on every phone.

The event preview screen also has **Share QR Code**, so participants can pass it on.

### How do I send it to someone with no signal?

- **They already have Conductor open on their phone:** tap **Share QR Code**. They tap **Scan QR Code** inside Conductor and point the camera at your screen. No internet is needed. If the event is too big for one QR code, tap **Beam to a phone**.
- **They have never opened Conductor:** they need the app first. **Share This App** (home screen) or **Share as File** sends it as a file, but that is not yet confirmed on every phone.

Best plan: ask everyone to open Conductor and load the event while they still have signal.

### How do I move it from my computer to my phone?

1. On the computer, open the event and tap **Share QR Code**.
2. On the phone, open Conductor and tap **Scan QR Code**.
3. Point the phone at the computer screen.

For big events, tap **Beam to a phone** on the computer. It plays a moving QR code. Hold the phone steady until the progress bar fills.

This moves the event, not your draft. Keep editing on the computer. Recordings move separately: see the next answer.

### How do I record my own voice?

1. In the editor's timeline, tap **+ Add Action** (or the pencil on a step).
2. Tap **🎤 Record**, speak, tap **⏹ Stop**.
3. Tap **✓ Use This Recording**, then **Save**.

To do them all in one go, tap **🎤 Optional: record everything at once**.

**Your recordings do not travel inside the link, code or QR code.** On **Review & Share**, tap **Share Voice Pack** (or **Beam via QR to a Nearby Phone**) and send that to everyone too. They add it with **Manage Packs** → **Import Pack (.zip)**, or receive the beam with **Scan QR Code**. A password on the event does not protect the voice pack.

### How do I use someone else's voice or a sound effect?

Voices are real recordings: yours or another person's. Sounds are audio files.

- **Another person's voice:** they record in Conductor and send you their voice pack. Import it. In the step's **Resource Pack** list pick their pack, then pick the recording.
- **A sound effect or music:** the editor cannot upload a single audio file. Put the file in a [resource pack](#creating-packs-from-scratch), import the pack, and pick it on the step. Set the step's **Playback mode** to **Clip**.

Everyone who should hear it needs the same pack. A phone without it has the built-in robot voice read the step's words instead.

### How do I make it repeat?

In step 1 of the editor, tick **Repeat the sequence**. Choose **until a set time** or **a set number of times**, and the **Rest between repeats**. See [Repeating an Event](#repeating-an-event).

### How do I make a speaker play clips while people act?

Make two events with the same start time:

- One for the phone on the speaker, with **Playback mode** set to **Clip** and a recording on every step.
- One for the people, with **Playback mode** set to **Cue**.

Send each to the right phones. If you want every phone to play a clip at some step, set just that step to **Clip** in one shared event.

### How do I put a password on it?

On **Review & Share**, tick **Password protect** and type the password twice. Then share as usual. Tell people the password separately. Use 8 characters or more: anyone who has the link can try guesses. People need a current copy of Conductor to open it.

### Several scripts, one event

Different roles can have their own scripts, all at the same start time.

1. Make the first script and go to **Review & Share**.
2. Tap **Add Another Script to This Event**. The start time, time zone and description are copied. Give it its own title, such as the role, and add its steps.
3. On **Review & Share**, pick **What to share**: this script, only one of the others, or the whole event.

Whoever opens the whole event picks their script from a list. The home screen groups your scripts by event. **Copy** makes another script from one you have. If you change the start time later, change it in each script.

**Your scripts are signed.** The first time you share, Conductor makes a key for the event and shows a badge of four words. Announce those four words where people already trust you, so they can check a code against them. The phone then keeps a key that shows it made the event. If you do not want that, tick **Share unsigned** before you share.

To sign from a second phone, or with somebody organizing with you, tap **Save a locked backup**. Write down the passphrase, which is shown once. On the other phone, tap **Import Event File** on the home screen, pick the file and type the passphrase. Anyone with the file and the passphrase can sign as your event. If two of you change the same script, open the other organizer's latest code in Conductor before you edit, so that your version counts as the newer one.

A signature covers the script, not the recordings in a voice pack. Your recordings carry an id that is the same in all your events, signed or not, so anyone who has two events that use them can see that they belong together.

### Lost your event key?

A key is deleted 7 days after its event ends, unless you tick **Keep this key longer**. Clearing the phone or the browser's data removes it too.

- **You have a locked backup:** load it, and the badge stays the same.
- **You have no backup:** share the script again. Conductor asks, then makes a new key and a new badge. Announce the new badge the way you announced the first one, and say that it replaces it. People who joined with the old badge see "NOT from the event you joined" and can switch.

If somebody else may have your key, delete it under **Event key**, share again and announce the new badge. A key that got out cannot be cancelled.

### Is my event private?

Conductor does not send your event to a server, and there are no accounts or tracking. But **anyone who gets the link, code or QR code can open the event**, unless you put a password on it. That includes any meeting place written in it. It is only as private as the way you send it.

### How do I join an event?

See [Joining an Event](#joining-an-event-for-participants). In short: tap the link, or open Conductor and tap **Scan QR Code**, or paste the code and tap **Load Event**.

### Is this really my organizer's code?

The top of the preview says where a code comes from. An organizer can **sign** an event. It then has a **badge** of four words, said as two pairs, such as "Crimson Falcon, Quiet Harbor".

- **The first time:** compare all four words with the ones your organizer announced, out loud or in a group you already know. Do not go by a badge printed next to the code: whoever made the code could print that too. If they match, tap **This Is My Event**. Going live does the same. Practice does not.
- **After that:** a code from the same event says **Signed by the same event you joined**. You do not have to compare the words again.
- **NOT from the event you joined:** it was signed with another key. The app shows both badges and asks once more before going live. If the one you joined was the wrong one, tap **I joined the wrong one: switch to this badge**.
- **Not signed:** the code can't show who made it. That is normal: every link made before signing looks like this, and older copies of Conductor drop the signature. If your organizer announced a badge, ask them for a copy that carries it.
- **Older copy**, or **two different copies with the same version number:** ask your organizer which one to use.

Below that, **What this phone will say** lists the exact words of every step, so you can read them before you take part.

**What a badge can't tell you.** It shows that two codes were made with the same key. It does not show that the person holding the key means well, and there is no way to cancel a stolen key. It does not cover recordings, which come from a voice pack. A copied website can show any badge it likes, so scan from inside the Conductor you already have.

**What your phone keeps.** For an event you joined: its key, its badge, fingerprints of its name and scripts, and dates. So the phone does keep a fingerprint of the event's name: nobody can read the name from it, but someone who guesses the name can check the guess. It is removed when you open Conductor more than a day after the event ended, and by **Clear This Phone**. Until then, someone holding your phone and the event's code could tell that you joined it.

To find out what any other QR code or link is, tap **Check a Code** on the Home screen. It explains the code in words and opens nothing.

### How do I put Conductor on my Home Screen?

- **iPhone:** open it in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open the browser menu, then **Add to Home screen** or **Install app**.

Open it from the new icon once while you have signal. On iPhone the icon keeps its own data, separate from Safari, so import voice packs there too. A tapped link opens in Safari, not in the icon, so in the icon use **Scan QR Code** or paste the code.

### How do I rehearse?

Open the event and tap **Start Practice (rehearse now)**. The **Speed** slider goes up to 5×. Tap **Stop** when you are done. Practice works at any time.

### What if I arrive late?

Load the event and tap **Go Live (real event time)**. If it is still running you join part way, and the app says how many cues have passed. A repeating event carries on with the next round. If the event has already run, **Start Practice** still plays it through. For an old event, Go Live may offer to restart it on your phone only.

### What if my phone is locked?

Tap **Go Live**, read the **Session Ready?** list, tap **Enter Live**, and only then lock the phone. If the list says **Keep screen on**, do that. Events that need more than 60 minutes of audio cannot play while locked. Locked-phone audio was tested on iPhone with iOS 18 only. See [Phone in Your Pocket](#phone-in-your-pocket).

### Why is there no sound?

- Turn up the **media** volume.
- On the Practice or Live screen, check the speaker button is not muted.
- Run **Start Practice** first so you hear it before the real event.
- If it says **Track paused. Tap to resume.**, tap it.
- Still nothing? Tap **Sound not working? Check your phone** on the home screen.

### Do I need internet during the event?

No, as long as you opened Conductor and loaded the event beforehand.

### Why doesn't my iPhone vibrate?

iPhones do not allow vibration from web apps. Vibration works on Android. Sound, timing and pictures work on both.

### How do I make the text bigger?

Use **Text size** on the home, Preview, Practice or Live screen.

---

## Quick Start (5 Steps)

### Step 1: Get the App

You have two options:

- **Use it online** — Open [quidam2k.github.io/conductor/](https://quidam2k.github.io/conductor/) in your phone's browser
- **Download it** — Save `conductor.html` to your device. It works offline, straight from your files

Either way, you get the same app. The download is nice because it works without internet forever.

### Step 2: Try the Demo

When you open the app, you'll see a green **Try the Demo** button near the top. Tap it to load a pre-built sample called "The Stillness." It works immediately — no downloads or resource pack needed.

### Step 3: Preview and Practice

After loading the demo, you'll see a preview screen showing:
- The event title and description
- A list of all the timed cues
- When the event is scheduled to start

Tap **Start Practice (rehearse now)** to run through the event at your own pace. Use the speed slider to go faster (up to 5×). You hear each cue at the right time.

### Step 4: Import a Resource Pack (Optional)

The app reads typed cues with a built-in robot voice by default. It's built to be understood, not to sound natural, so it sounds robotic.

For better audio, import a **resource pack** — a zip file with pre-recorded voice cues. See the [Importing a Resource Pack](#importing-a-resource-pack) section below.

### Step 5: Share with Others

From the preview screen, tap **Share QR Code**. It shows a code others can scan, plus these buttons:
- **Copy Link** — copies the link so you can paste it into a message
- **Share via...** — your phone's share menu
- **Share File** — sends one HTML file with both the app and the event inside
- **Beam to a phone (animated QR)** — plays a moving QR code the other phone scans with its **Scan QR Code** button. Works even for events too big for a single QR code, and needs no network — see [The Desktop → Phone Workflow](#the-desktop--phone-workflow) below

Some buttons only show where the browser supports them.

The person who receives your link just taps it and they're in. No install, no signup.

---

## Joining an Event (for Participants)

Someone shared an event with you? Here's how to get in — pick whichever matches how they sent it:

- **They texted or messaged you a link** — Just tap it. The app opens with the event already loaded. If you don't have the app cached yet, the link opens the online version; it works the same.
- **They're showing a QR code on their screen** — Open Conductor, tap **Scan QR Code**, and point your camera at their screen. You'll drop straight into the event preview.
- **They're showing an *animated* QR code (a "beam")** — Same thing: tap **Scan QR Code** and hold your camera on their screen. Keep it steady — the code cycles through frames and a progress bar fills as it receives. When it finishes you're in. (This is how larger events and resource packs transfer with no network.)
- **They sent you a file** (AirDrop / Quick Share / a `conductor.html`) — Open it. If it's a bundled file, it *is* the app with the event baked in. (Not yet confirmed on iPhone. If a file doesn't open, ask for the link or QR code instead, and tell us.)
- **You have an event code** (a string starting `v1`) — Open Conductor, paste it into the box that says "Paste an event code or event text here...", and tap **Load Event**. Paste the code only, not a whole link. If all you have is a link, tap it, or copy just the part after the `#`.

Once you're in, tap **Start Practice** to rehearse, then tap **Go Live** when the real event is close — Live opens 20 minutes before the first cue (see [Going Live](#going-live)). If the event is password-protected, you'll be asked for the password the organizer gave you.

---

## The Desktop → Phone Workflow

The most comfortable way to *build* an event is on a desktop or laptop — a real keyboard and mouse make writing the timeline fast. But you'll *run* it from your phone. Here's the bridge, and it needs no cables, accounts, or even a network at the phone:

1. **Build it on the desktop.** Open Conductor in a desktop browser and create your event with the built-in editor (or paste a text/JSON script).
2. **Open Share.** On **Review & Share** or the preview, tap **Share QR Code**.
3. **Beam it.** Tap **Beam to a phone**. The desktop screen shows an animated QR code — a rotating sequence of frames that carries the whole event, even one too large for a single static QR.
4. **Scan on the phone.** On the phone, open Conductor and tap **Scan QR Code**. Hold the camera up to the desktop screen and keep it steady. A progress bar fills as frames arrive.
5. **You're in.** When the transfer completes, the phone jumps straight to the event preview. Practice, then go live from the phone (Live opens 20 minutes before the first cue).

This is the same animated-QR "beam" used for resource packs — it now carries events too. Nothing leaves the two devices: no server, no upload, no link to intercept. It's ideal when you've drafted something big at a desk and just want it on the phone you'll actually carry.

> **Tip:** For small events, the plain static **QR Code** or **Copy Link** is quicker. Reach for **Beam** when the event is large, when you want a purely device-to-device handoff, or when there's no network to paste a link into.

---

## Making the Text Bigger

Small text on a phone in bright sun is hard for anyone. Conductor has a **Text size** control with four steps (from normal up to largest) that zooms the whole interface. It's on the home screen *and* on the Preview, Practice, and Live screens — so you can bump the size up mid-event without stopping, right when you need to read a cue at arm's length.

Your choice is remembered on that device and applies everywhere in the app until you change it. The principle: it shouldn't matter how old your eyes are — you can still use it.

---

## Importing a Resource Pack

Resource packs replace the built-in robot voice with real voice recordings. They're optional — everything works without them — but they sound much better.

### What You Need

A resource pack is a `.zip` file containing audio files and a `manifest.json` that tells the app what's inside.

### How to Import

1. Open Conductor in your browser
2. On the main screen, tap **Import Resource Pack**, or tap **Manage Packs** and then **Import Pack (.zip)**
3. Pick your `.zip` file from your device
4. The app reads the zip, checks its contents, and shows you what it found

For the demo events, the preview screen may also offer an **Install voices** button.

### What to Expect

After a successful import, you'll see:
- The pack name
- How many audio cues it contains
- If it includes any bundled events (demo scripts)
- A validation report showing which cues are covered

A step plays a recording only when it names that pack and that cue. The demo events already do. In your own events, pick them in the editor (**Resource Pack**, then the cue) or write them in JSON. Importing a pack does not change typed text by itself. If a named recording is missing, the robot voice reads the step's words.

### The Demo Packs

Each demo event has its own small voice pack — roughly 100–350 KB, so it downloads in seconds even on weak signal and is small enough to beam phone-to-phone via QR. Each pack bundles one event script plus every voice cue that event uses (and the shared "Get ready to…" prep lead):

- [The Stillness](packs/demo-the-stillness.zip) — freeze mob: sudden collective stillness, no props
- [The Bloom](packs/demo-the-bloom.zip) — umbrella performance: raise, open, sway, light, close
- [Lights Out](packs/demo-lights-out.zip) — phone flashlights in the dark, evening event
- [The Signal](packs/demo-the-signal.zip) — sign reveal: step forward, raise, flip, hold
- [The Stand](packs/demo-the-stand.zip) — stationary umbrella formation (pairs with The Walk)
- [The Walk](packs/demo-the-walk.zip) — movement with lights through the formation (pairs with The Stand)
- [The Murmur](packs/demo-the-murmur.zip) — synchronized sound and movement, eerie and theatrical
- [The Cascade](packs/demo-the-cascade.zip) — rapid-fire cue bursts in a one-minute run

---

## Creating Events

There are three ways to create events. Pick whichever feels most natural.

### Option 1: Use the Built-in Editor

The easiest way. No coding, no special formats.

1. Tap **Create New Event** on the main screen
2. **Step 1** — Fill in the title, description, start time, and timezone, then tap **Next: Timeline**. Also here:
   - **Playback mode** — *Cue* (a beep prompts a person, the default) or *Clip* (the phone plays a recorded clip). See [Cues and Clips](#cues-and-clips)
   - **Warning before each step** — your own words instead of "Get ready to", as short as one syllable. Tick **Say only this, not the step's name** to have nothing else said
   - **Repeat the sequence** — loop it until a set time or a set number of times, with a rest between rounds. See [Repeating an Event](#repeating-an-event)
3. **Step 2** — Build your timeline:
   - Tap **+ Add Action** to add a cue
   - Set the time offset (minutes and seconds from the start)
   - Type what should be announced (e.g., "Freeze in place")
   - Choose a style (normal, emphasis, or alert), and a per-step playback mode (Default, Cue, or Clip)
   - Toggle countdown, notice, and haptic options
   - Tap **🎤 Record** to record your own cue, or **🎤 Optional: record everything at once**. Recordings sound much better than the robot voice
4. **Step 3 (Review & Share)** — Check everything, then share by link, code, QR code, or file

The editor saves drafts as you go, including when you leave it. They are listed under **My Drafts** on the main screen. To keep a copy of one or move it to another device, tap **Export** beside it: you get a file named after the title, ending in `-draft.json`. **Import Event File** reads it back into the editor as a new draft.

### Option 2: Write a Text File

For more control, write your event in any text editor. Save it as a `.txt` file and import it, or paste the text directly into the input field.

Here's a complete example:

```
# My event — lines starting with # are comments
Title: Flash Mob at Central Park
Description: Meet by the fountain, east side
Start: 2026-03-15 2:00 PM
Timezone: America/New_York
Countdown: true      # event-level: all actions get a countdown by default

0:00  Get ready
0:15  [emphasis] Wave left
0:30  [emphasis, countdown] Wave right
1:00  [alert, countdown:3, haptic:triple] Jump!
1:30  Freeze in place
2:00  Walk away casually
```

**The basics:**
- Put your title, start time, and other settings at the top
- Leave a blank line, then list your actions
- Each action is a timestamp, a space, then the text to speak
- Timestamps count up from the event start: `0:00` = start, `1:30` = one minute thirty seconds in

> **Countdown — two levels:** The header `Countdown: true` turns on a countdown for *every* action in the event by default. The per-action tag `[countdown]` (or `[no-countdown]`) overrides that default for a single action.

**Notices, styles, and haptics:**

Before each action, the app gives you a heads-up (e.g., "Get ready to wave left"). These advance warnings are called **notices**. You can control them with `NotifyWindow` (event-level) or `[notify:N]` / `[no-notify]` (per-action). With a resource pack installed, the heads-up is assembled from the pack's "Get ready to…" prep-lead clip plus the named cue clips — so it plays in the pack voice, even from a pocket.

The three **styles** change how an action looks on screen:
- `normal` — blue (default)
- `emphasis` — gold highlight
- `alert` — red/urgent

**Haptic** (vibration) tags make the phone vibrate on cue. Note: haptic works on Android. iPhones do not support vibration from web apps.

**Tags** go in square brackets before the action text:
- `[emphasis]` — highlighted gold style
- `[alert]` — urgent red style
- `[countdown]` — plays an audible countdown (ascending beeps) leading into the action
- `[countdown:3]` — a shorter countdown (fits up to 3 beeps before the cue)
- `[haptic:triple]` — vibration pattern

Combine them with commas: `[alert, countdown:3, haptic:triple]`

**Timezone:** `Start` is read as a clock time *in the `Timezone` you give* — 2:00 PM New York stays 2:00 PM New York on a phone in California. Leave `Timezone` out and it uses the phone's own zone.

For the full reference with all tags, briefing blocks, and advanced features, see [TEXT_FORMAT.md](TEXT_FORMAT.md).

### Option 3: Write JSON

For programmers or anyone generating events from code, you can write raw JSON:

```json
{
  "title": "Flash Mob",
  "startTime": "2026-03-15T14:00:00-04:00",
  "timezone": "America/New_York",
  "description": "Meet by the fountain",
  "timeline": [
    { "time": 0, "text": "Get ready" },
    { "time": 15, "text": "Wave left", "style": "emphasis" },
    { "time": 30, "text": "Wave right", "style": "emphasis", "countdown": true },
    { "time": 60, "text": "Jump!", "style": "alert", "countdown": 3, "haptic": "triple" }
  ]
}
```

Paste the JSON into the input field or save it as a `.json` file and import it.

---

## Cues and Clips

Every step in an event plays one of two ways:

- **Cue** (the default) — countdown beeps, then a beep on the moment, and a *person* acts or speaks. The app gives a "Get ready to…" heads-up first.
- **Clip** — the *phone itself* plays a recorded clip at that moment. No beeps, no heads-up — the clip is the moment. Clips can be any length and may overlap later steps: music beds, crowd murmur, a phone on a speaker playing its part.

Set the default for the whole event (editor **Playback mode**, or `Mode: clip` in a text file), then override any single step (the step's Default/Cue/Clip toggle, or a `[clip]` / `[cue]` tag). One event can mix both. A clip step needs recorded audio to play in a pocket — without it, the built-in robot voice reads the line, and that is baked into the pocket track too (recordings sound far better).

---

## Repeating an Event

Turn on **Repeat the sequence** (or use the text headers) to loop the whole timeline:

- **Until a set time** (`RepeatUntil:`) — everyone stops at the same moment, so latecomers still join a round in progress.
- **A set number of times** (`Repeat: 3`) — best for a rehearsed drill where everyone starts together.
- **Rest between repeats** (`Coda:`, default 4 seconds) — the pause between rounds.

Set both and whichever ends first wins. Details in [TEXT_FORMAT.md](TEXT_FORMAT.md).

---

## Going Live

**Practice** works any time. **Go Live** opens **20 minutes before the first cue**. Tap it earlier and the app tells you when Live opens and suggests practicing meanwhile.

Why: going live builds the event's whole audio track up front so it keeps playing with your phone locked in a pocket — and starts holding the screen and audio awake. Doing that hours early wastes battery and memory. If an event's times have all passed (an old draft), Go Live offers to restart it one minute from now.

---

## Adapting a Demo Pack

Want to use a demo pack as a starting point for your own? Here's how.

### What's Inside the Zip

```
demo-the-stillness.zip
├── manifest.json              # Describes the pack contents
├── voices/
│   ├── freeze.mp3             # Action cues
│   ├── hold.mp3
│   ├── prep-lead.mp3          # The "Get ready to…" prep lead
│   └── ...
└── events/
    └── the-stillness.json     # The bundled event script
```

### Swapping Audio Files

1. **Unzip** the demo pack to a folder on your computer
2. **Replace** any audio file with your own recording, keeping the **same filename** (or update the manifest to match a new name)
3. Audio format: WAV or MP3, any sample rate. Keep files under 500KB each for best performance
4. **Re-zip** the folder contents (not the folder itself — the files should be at the root of the zip)
5. **Import** your modified zip into the app

### Editing the Manifest

The `manifest.json` tells the app what cues are in the pack. If you add or remove audio files, update the manifest to match.

Cues are listed as key-value pairs — the key is the cue ID and the value is the file path:

```json
{
  "cues": {
    "hold": "voices/hold.wav",
    "walk": "voices/walk.wav"
  }
}
```

- **Key** (e.g. `"hold"`) — The cue identifier. This is what events reference
- **Value** (e.g. `"voices/hold.wav"`) — Path to the audio file inside the zip

### Adding Your Own Cues

To add a cue that doesn't exist in the demo pack:

1. Record your audio file
2. Put it in the `voices/` folder
3. Add an entry to the `cues` object in `manifest.json`
4. On the step that should use it, pick the pack and the cue in the editor, or set `pack` and `cue` in JSON. Text files cannot name recordings

---

## Creating Packs from Scratch

### Minimum Viable Pack

You only need two things: a `manifest.json` and at least one audio file.

**manifest.json:**
```json
{
  "id": "my-pack",
  "name": "My Custom Pack",
  "version": "1.0.0",
  "cues": {
    "go": "voices/go.wav"
  }
}
```

**Folder structure:**
```
my-pack/
├── manifest.json
└── voices/
    └── go.wav
```

Zip it up and import it. Then, on the step that should use it, pick this pack and the `go` cue in the editor (or set `"pack": "my-pack"` and `"cue": "go"` in JSON).

### Folder Conventions

| Folder | What goes in it |
|--------|----------------|
| `audio/` | Clips — music beds, sound effects, longer recordings |
| `voices/` | Action cues — the main spoken prompts — plus the `prep-lead` clip |
| `events/` | Bundled event scripts (JSON format) |

These are conventions, not requirements. The app finds each cue's file by the path listed for it under `cues`, so you could put everything in one folder if you wanted. But following the convention makes packs easier to understand and share.

### Recording Tips

- **Cues short, clips any length** — a spoken cue ("Freeze") works best at 1–3 seconds so it lands on the beat. Clips (music, murmur, full spoken lines) can run as long as you like and may overlap the next step
- **Be clear** — Speak at a normal pace, enunciate. This plays through phone speakers in noisy environments
- **Consistent volume** — Normalize your recordings so they're all roughly the same loudness
- **WAV or MP3** — Both work. WAV is higher quality, MP3 is smaller. For voice cues, MP3 is fine
- **The prep lead** — Record one clip that says just "Get ready to…" and store it under the reserved cue ID `prep-lead`. The app glues it to your cue clips to build every advance warning ("Get ready to… freeze"), so one take covers the whole pack. If it says other words, name them in the manifest's `leadIn` field: it plays only for events that use the same words

### Bundling Events

To include event scripts in your pack:

1. Create your events (using the editor or text format)
2. Write each one as a JSON event file, as in [Option 3](#option-3-write-json). The editor's **Export** button cannot make these: it saves a draft, which does not work inside a pack
3. Put them in the `events/` folder
4. Add them to the manifest:

```json
{
  "id": "my-pack",
  "name": "My Pack",
  "version": "1.0.0",
  "events": [
    { "file": "events/my-event.json", "name": "My Cool Event" }
  ],
  "cues": {
    "go": "voices/go.wav",
    "freeze": "voices/freeze.wav"
  }
}
```

When someone imports your pack, the app validates that your audio cues cover all the actions in your bundled events and shows a report.

### Validation

When you import a pack, the app checks:
- Is the manifest valid JSON with required fields?
- Does every path under `cues` point to a file in the zip?
- For bundled events: are all action cues covered by audio files?

If something's missing, you'll see a warning with details about what's not covered. The event will still work — uncovered cues are just read by the robot voice.

---

## Phone in Your Pocket

The realistic live-event posture is phone locked, in a pocket — eyes on your surroundings, hands free. Conductor is built for that: when an event goes live, the app pre-renders every countdown beep, trigger beep, and resource-pack voice cue into one continuous audio track that keeps playing with the screen off.

Tested on iPhone (iOS 18) with the phone locked in a pocket. iOS 26 and longer events are being tested now. [Help us test](https://quidam2k.github.io/conductor/test/).

What keeps playing from a pocket:

- **Countdown beeps** — the ascending beeps before each action
- **Trigger beeps** — the "go" beep at the action moment
- **Resource-pack voice cues** — spoken cues from an imported pack
- **Clips** — recorded clips on clip-mode steps
- **"Get ready to…" heads-ups** — stitched from the pack's `prep-lead` clip plus the named cue clips

Typed cue text is covered too: the app has a built-in robot voice (US English only) that reads the trigger word, "Get ready to…" heads-ups (even when the pack has no `prep-lead` clip), and clip-mode lines with no recording. Those lines are pre-rendered into the same track, so they are meant to keep playing with the screen locked. The locked-screen playback of that track is what has been tested on iOS 18; nobody has yet tested the robot-voice lines on a locked phone. The robot voice is about being understood, not sounding natural; recordings sound much better.

The one exception: if the robot voice fails to load, the app falls back to your phone's own speech, which only plays while the screen is on. The Sound check tells you if that happens.

For organizers:

- **Want the best spoken cues in pockets? Use a resource pack.** Recordings (a pack or My Voice) sound much better than the robot voice. Cover your event's cues with recordings and the pocketed experience is fully voiced by real voices.
- **No pack? The robot voice and beeps carry the event.** Every action still gets its countdown and trigger beeps, and the robot voice reads your cue text — brief participants beforehand on what the sequence means.
- **Brief before pockets.** Briefing blocks are read on screen before phones are put away — put roles, sequence, and signals there.

On the rare browser that can't pre-render audio, the app warns you when you go live — keep the screen on there.

---

## If Something Changes During an Event

There is no remote stop. Conductor has no server and phones don't talk to each other, so once a phone is live nothing the organizer does can reach it. Only that phone's own Stop button stops it.

Plan for that before the event:

- **Agree a stop signal in advance.** Pick something everyone can see or hear without looking at a phone, and write it in the briefing's `abort` line.
- **Tell participants what the signal means.** For example: stop, and leave at walking pace.

Nobody can clear someone else's phone either. Each person can remove their own drafts, packs and recordings with **Clear This Phone** at the bottom of the home screen. It doesn't clear browser history or files that were downloaded, and a browser tab, a Home Screen icon and a downloaded copy each keep their own data, so clear each one that was used.

---

## Reference

- **[TEXT_FORMAT.md](TEXT_FORMAT.md)** — Complete reference for the text event format (all tags, briefing blocks, config headers)
- **[RESOURCE_PACK_FORMAT.md](RESOURCE_PACK_FORMAT.md)** — Technical specification for resource pack structure and manifest schema

---

## Tips

- **Practice first** — Always run through your event in practice mode before the real thing. Use the speed slider to go fast. Go Live opens 20 minutes before the first cue
- **Pocket it** — Once you're live, lock the phone and pocket it. Beeps, recordings, and the built-in robot voice are pre-rendered and meant to keep playing. Disable battery saver so the browser isn't killed mid-event
- **Encryption** — For private events, enable password protection. Uses AES-256-GCM encryption. The password never leaves the device
- **Offline works** — Once you've opened the app in your browser, it saves a copy of itself. It works without internet after that
- **Phone-to-phone** — Show a QR code on your screen, others scan it with **Scan QR Code**. No internet is needed if they already have Conductor open
- **Beam the big ones** — Build on a desktop, then **Beam to a phone** (animated QR) to move even large events device-to-device with no network. See [The Desktop → Phone Workflow](#the-desktop--phone-workflow)
- **Bigger text, any time** — The **Text size** control is on every event screen, so you can zoom up mid-event without stopping
- **Briefing blocks** — Add rally points, exit routes, and role assignments that display before the event starts. See TEXT_FORMAT.md for details
