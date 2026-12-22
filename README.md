# Conductor

**Coordinate groups in real time with shared timed cues. No accounts, no servers, no app required.**

**How do I…?** Short answers about making, sending and joining events are at the top of the [guide](https://quidam2k.github.io/conductor/GUIDE.html#how-do-i).

**Got an iPhone? We need testers → [Help Us Test](https://quidam2k.github.io/conductor/test/)**

**[▶ Open Conductor](https://quidam2k.github.io/conductor/)** · [Try the demo](https://quidam2k.github.io/conductor/index.html?demo) · [Getting started](https://quidam2k.github.io/conductor/start.html) · [What's new](https://quidam2k.github.io/conductor/changelog.html)

![Three phone screens: the Conductor home screen, an event preview listing its timed steps, and practice mode with the circular countdown](docs/screens.png)

Conductor is a free web app for coordinating groups of people in real time — performances, community events, demonstrations, art installations. An organizer creates a timed sequence of cues, shares it as a link, and every participant's phone plays the same cues at the same moment.

No app to install, no account to make, no server in the middle. You open a link in your browser and you're in — the event itself lives inside the link.

Designed for peaceful coordination. No telemetry, no tracking, no data collection. By design.

> 🚧 **Work in progress.** Conductor already works — and it gets better every week. If something breaks or you wish it did something it doesn't, [open an issue](https://github.com/Quidam2k/conductor/issues) — bug reports and feature requests genuinely shape what gets built next.

## How It Works

1. **Create** — Build a timed sequence of spoken cues, vibrations, and audio in your browser
2. **Share** — The entire event compresses into a URL, QR code, or downloadable file
3. **Open** — Participants tap the link. No install, no signup, no app store
4. **Coordinate** — Everyone's device counts down together with audio and haptic cues

Your event lives in the link itself. Conductor never sends it to a server, and there are no accounts or tracking. The link is only as private as the way you send it, so use a password for anything sensitive.

## Try It

**[Try the Demo](https://quidam2k.github.io/conductor/index.html?demo)** — loads a sample event right in your browser, no download needed

**[Getting Started](https://quidam2k.github.io/conductor/start.html)** — download, tutorial, and walkthrough

**[What's New](https://quidam2k.github.io/conductor/changelog.html)** — recent changes, build by build

## Help Wanted — Contribute From Anywhere

You don't have to be in the room to help. Record a few voice cues in your own voice, write a short event script, or just try to break it and tell us how — all on your own time. **[Help from Anywhere](https://quidam2k.github.io/conductor/help.html)** ([HELP.md](docs/HELP.md)) walks a first-timer through exactly what to do and where to send it (a GitHub issue works today — no account of ours needed). The page refreshes on a regular cadence with the current week's ask.

## Features

- **No Server** — Events live in URLs. Works on any static host or completely offline
- **No Install** — Progressive Web App runs in any modern browser
- **No Accounts** — No signup, no tracking, no data collection
- **Encryption** — Events can be password-protected with AES-256-GCM encryption (`v1f_` prefix; older `v1e_` links still open)
- **Event Editor** — Built-in 3-step wizard with timeline builder, live preview, and practice mode
- **Resource Packs** — Optional zip files with real voice recordings or sound effects. Record cues in your own voice right in the editor and share them as a pack
- **Briefing Blocks** — Pre-event briefings displayed before coordination begins
- **QR Scanning** — Camera-based QR scanning for phone-to-phone event sharing
- **QR Beam** — Animated-QR, device-to-device transfer for events *and* resource packs — moves a desktop-built or oversized event onto a phone with no network (build at a keyboard, beam to the phone you'll carry)
- **Adjustable Text Size** — A four-step whole-UI zoom on the home screen and every event screen, so cues stay readable at arm's length and can be bumped up mid-event
- **Event Drafts** — Save work-in-progress events to IndexedDB, resume editing later
- **Bundle Sharing** — Download a self-contained HTML file with both the app and your event baked in
- **Multi-Format Input** — Paste event codes, event text or JSON, or open files
- **Practice Mode** — Rehearse at variable speed (1-5x) before the real event
- **Cues and Clips** — Each step is either a *cue* (beeps count a person in to act or speak) or a *clip* (the phone itself plays a recording — no beeps, any length, clips can overlap). Mix both in one event; a phone on a speaker becomes part of the show
- **Repeat** — Loop the whole sequence a set number of times or until a clock time, with an optional pause between rounds
- **Random Takes** — A step can list several recordings (JSON events, for now); each phone picks one, so a crowd plays a mix
- **Live Window** — Go Live opens 20 minutes before the first cue (so a phone isn't left running for hours ahead of time); Practice works any time
- **Pocket-Ready Audio** — When you go live, beeps, "Get ready to…" preps, pack voice cues, and typed cue text (read by a built-in robot voice) are pre-rendered into one continuous track that keeps playing with the phone locked in a pocket. The track was tested on iPhone (iOS 18) with the phone locked in a pocket; the robot voice, iOS 26 and longer events are being tested now. [Help us test](https://quidam2k.github.io/conductor/test/).
- **Audio & Haptics** — Countdown and trigger beeps, resource pack voice cues, vibration patterns; a built-in robot voice reads typed cue text (recordings sound far better)
- **Cross-Platform** — Works on Android, iPhone, desktop — anything with a browser (iPhones don't vibrate)

## Privacy & Security

Conductor is built to be private by default:

- **No telemetry** — The app sends nothing. No analytics, no tracking pixels, no phone-home
- **No accounts** — No registration, no login, no user database
- **No server** — Event data lives in the URL fragment (`#`), which browsers never send to servers
- **Encryption** — Events can be encrypted with AES-256-GCM. The password never leaves the participant's device
- **Offline** — Works from a local file with no internet connection
- **Clear This Phone** — One button removes the drafts, packs and recordings stored on a device (not browser history or downloaded files)
- **No remote stop** — Once a phone is live, only that phone can stop it. Agree a stop signal in advance
- **Open source** — AGPL-3.0, inspect every line

## The Demo Packs

Each demo event has its own small voice pack (roughly 100–350 KB — quick to download even on weak signal, and small enough to beam phone-to-phone via QR). Each pack bundles one event script plus every voice cue that event uses:

- **The Stillness** — Freeze mob: sudden collective stillness, no props
- **The Bloom** — Umbrella performance: raise, open, sway, light, close
- **Lights Out** — Phone flashlights in the dark, evening event
- **The Signal** — Sign reveal: step forward, raise, flip, hold
- **The Stand** — Stationary umbrella formation (pairs with The Walk)
- **The Walk** — Movement with lights through the formation (pairs with The Stand)
- **The Murmur** — Synchronized sound and movement, eerie and theatrical
- **The Cascade** — Rapid-fire cue bursts in a one-minute run, a stress test for close-spaced timing

Download packs from the [Getting Started](https://quidam2k.github.io/conductor/start.html) page or grab them from the `docs/packs/` folder (`demo-the-stillness.zip`, `demo-the-bloom.zip`, …). The app also has a built-in demo ("The Stillness") that works immediately — beep countdowns keep sounding even with the phone locked in a pocket. Tested on iPhone (iOS 18) with the phone locked in a pocket. iOS 26 and longer events are being tested now. [Help us test](https://quidam2k.github.io/conductor/test/).

More example scripts live in [`docs/demos/`](docs/demos/) as plain text you can paste into the app — including `clip-mode-demo.txt`, a short tour of cue mode vs clip mode (it uses the built-in robot voice in place of recordings).

## Concepts & Techniques

### Split Conductor
Use a cheap old phone as a dedicated music/audio player paired to a Bluetooth speaker (in a backpack, for example). Separates the music device from the participant's main phone — one coordinates, the other provides atmosphere.

### The Claque
Station a few trusted participants (a "claque") in the crowd. They serve multiple roles:
- **Audience seeding** — they start each action first and with confidence, giving bystanders permission to join (like a laugh track or applause catalyst)
- **Social proof** — their visible participation makes the event feel real and inviting
- **Safety anchors** — known to the organizer, they can de-escalate problems and serve as the event's immune system

### Night Events
Flashlights under translucent umbrellas create glowing orbs. Colored phone screens or clip-on lights add variety. Conductor's timed cues can coordinate color changes across the group.

### ROYGBIV Ordering
Sort umbrella or light positions by color spectrum (red → orange → yellow → green → blue → indigo → violet) for visual coherence. Works naturally when participants self-sort as they arrive.

### Design Philosophy
The best coordinated actions are **short** (under 5 minutes), **photogenic** (look striking on camera), **leaderless** (no visible organizer), and **resilient** (still work if half the group doesn't show). Conductor is built around these principles.

## Self-Hosting

Conductor is hard to take down: it's one file, and anyone can host a copy. Host your own:

1. **GitHub Pages** — Fork this repo, enable Pages on `docs/`
2. **Any Static Server** — Upload the `docs/` folder to Netlify, Vercel, or your own server
3. **IPFS** — Pin the `docs/` folder for decentralized hosting
4. **USB Stick (computers)** — Copy `conductor.html` to a thumb drive. One file, works offline. (Phones can't open an HTML file from a USB stick.)
5. **Local File** — Just open `conductor.html` from your filesystem. It works from `file://`

Events created on one host work on any other — the data is in the URL.

One note for file copies: a link has to point *somewhere* a recipient can open, so links shared from a copy opened as a local file (`file://`) point at the public mirror, `https://quidam2k.github.io/conductor/`. The event still lives entirely in the link, and recipients who already have the app can paste the event code (or scan the QR) into their own copy instead.

## Contributing

```bash
# Serve locally for development
cd docs && python -m http.server 8000

# Run tests (requires Playwright)
npx playwright test
```

Found a bug or have an idea? [Open an issue](https://github.com/Quidam2k/conductor/issues) — we'd love to hear from you.

### Contributors

- **[Quidam2k](https://github.com/Quidam2k)** — Creator, lead developer
- **[Teafaerie](https://github.com/Teafaerie)** — Design collaborator, iOS testing, resource pack vision. Did the on-device iPhone testing that shaped the locked-screen audio design, and drove the resource pack architecture through hands-on testing.

## License

**GNU Affero General Public License v3.0** (AGPL-3.0)

Use, modify, and distribute freely. Network service modifications must be released. Derivative works must be AGPL-3.0. This ensures improvements remain available to the community.

See [LICENSE](LICENSE) for full text.
