# Creating Events with a Text Editor

You can create Conductor events in any text editor — Notepad, VS Code, your phone's notes app, whatever. Save it as a `.txt` file and import it, or just paste the text directly into the input field.

## Quick Example

```
# Flash mob event — lines starting with # are comments
Title: Flash Mob at Central Park
Description: Meet by the fountain, east side
Start: 2026-03-15 2:00 PM
Timezone: America/New_York
NotifyWindow: 10
Countdown: true

0:00  Get ready
0:15  [emphasis] Wave left
0:30  [emphasis, countdown] Wave right
1:00  [alert, countdown:3, haptic:triple] Jump!
1:30  [no-notify] Freeze in place
```

## Headers

Put these at the top of the file, one per line:

| Header | Required? | Example |
|--------|-----------|---------|
| `Title` | Yes | `Title: Flash Mob at Central Park` |
| `Start` | Yes | `Start: 2026-03-15 2:00 PM` |
| `Description` | No | `Description: Meet by the fountain` |
| `Timezone` | No | `Timezone: America/New_York` |

If you leave out `Timezone`, it defaults to your browser's local timezone. When you give one, `Start` (and `RepeatUntil`) are read as clock times in that zone — `Start: 2026-11-15T19:00` with `Timezone: America/New_York` means 7 PM in New York wherever the phone is. A time ending in `Z` or an offset like `-05:00` is taken exactly as written.

`Timezone` takes a zone name such as `America/New_York`, `Europe/London` or `Asia/Tokyo` (the full list is the [IANA time zone database](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones)). These US labels also work and are read as the city zone, so daylight saving time is handled for you:

| You type | Read as |
|---|---|
| `EST`, `EDT`, `ET`, `Eastern`, `Eastern Time` | `America/New_York` |
| `CST`, `CDT`, `CT` | `America/Chicago` |
| `MST`, `MDT` | `America/Denver` |
| `PST`, `PDT`, `PT` | `America/Los_Angeles` |

Arizona has no daylight saving time, so use `America/Phoenix` there. Any other label (`UK`, `UTC+5`, `GMT+1`) is rejected with a message, so the event never starts at a time you did not mean.

**Start time is flexible** — all of these work:
- `2026-03-15 2:00 PM`
- `March 15, 2026 14:00`
- `2026-03-15T14:00`

It must include a clock time: a date on its own (`2026-03-15`) is rejected. Impossible dates and times (`2026-02-30`, `25:00`, `13:00 PM`) are rejected too, rather than rolled over to another day. A time that is skipped when the clocks go forward (2:30 AM on the night daylight saving starts) is rejected with a message; a time that happens twice when the clocks go back means the first one.

### Config Headers

These optional headers set event-level defaults:

| Header | What it does | Example |
|--------|-------------|---------|
| `NotifyWindow` | Default seconds before action to give notice (default: 10). A whole number; `0` means no heads-up | `NotifyWindow: 15` |
| `CountdownWindow` | Default countdown duration in whole seconds, at most 10 | `CountdownWindow: 5` |
| `Countdown` | Whether countdown is on by default (`true`/`false`) | `Countdown: true` |
| `Haptic` | Default haptic mode (`action`, `countdown`, or `off`) | `Haptic: countdown` |
| `RepeatUntil` | Loop the whole sequence until this wall-clock time (same date formats as `Start`) | `RepeatUntil: 2026-03-15 2:20 PM` |
| `Repeat` | Loop the whole sequence a fixed number of times, total (2 to 1000) | `Repeat: 3` |
| `Coda` | Rest in whole seconds between repeats (default: 4; `0` = no rest). Used with `RepeatUntil` or `Repeat` | `Coda: 10` |
| `Mode` | Playback mode for the whole event: `cue` (default) or `clip` | `Mode: clip` |
| `Lead-in` | Words spoken before each step's name, in place of "Get ready to" (at most 40 characters) | `Lead-in: Hup` |
| `Lead-in only` | `yes` speaks the lead-in by itself, without the step's name (default `no`) | `Lead-in only: yes` |

Per-action tags (below) override these event-level defaults.

### The spoken warning (`Lead-in`)

Before each step the app says "Get ready to" and the step's name. Set your own
words with `Lead-in:`. It can be very short, even one syllable your crowd knows
by ear:

| Headers | What is spoken before "Wave left" |
|---------|-----------------------------------|
| (none) | "Get ready to wave left" |
| `Lead-in: Hup` | "Hup wave left" |
| `Lead-in: Hup` and `Lead-in only: yes` | "Hup" |

A resource pack's `prep-lead` recording is played when it was recorded for the
same words. Otherwise the robot voice says yours. Clip steps have no warning. Versions of the app from before this
setting say "Get ready to".

### Playback mode: cue vs clip

Every step plays in one of two modes:

- **`cue`** (default) — the original behavior. A cue-beep (and optional "Get
  ready to…" heads-up) prompts a **person** to perform or speak. Beeps and the
  spoken action name are the coordination signal; the human is the voice.
- **`clip`** — the **speaker** plays a recorded audio clip for the step and the
  human is out of the loop. There is **no cue-beep** and no "Get ready to" prep —
  the clip *is* the moment. Clips can be long (a full spoken line, or a music
  bed), and clips are allowed to overlap/layer with later steps (this is how
  music beds and emergent-harmony `random` crowd-murmurs work).

Set the event default with the `Mode:` header, or set it per step with a `[clip]`
or `[cue]` tag. A single event may mix both — e.g. a `Mode: clip` scored piece
with one `[cue]` step where a person still speaks. A clip step with no resource-pack
audio falls back to the built-in robot voice reading the line (baked into the pocket track like the rest).

> **Pockets:** everything is pre-rendered into one track for a locked screen: clip
> mode's clips, cue mode's beeps + pack voices, and typed text read by the built-in
> robot voice. Recordings sound much better than the robot voice. See "Designing
> for Pockets" below.

#### Random takes (`randomCues`, JSON only)

A step can name several recordings and let each phone pick one — with a crowd of
phones, that's a layered murmur or chord from a single script. The text format has
no syntax for this yet; set it in the JSON format (see "Other Supported Formats")
with a `randomCues` list on the action:

```json
{ "time": "2026-03-15T18:02:00Z", "action": "Murmur",
  "randomCues": ["murmur-a", "murmur-b", "murmur-c"], "pack": "my-pack" }
```

Each phone picks among the takes its pack actually has, once per step — the
pocket track and the screen-on audio play the same take. In a repeating event,
each round picks again. A phone without the pack has the built-in robot voice read the
action text instead.

### Repeating a sequence (bounded repeat)

There are two ways to bound the loop, and they encode different intent:

- **`RepeatUntil`** — loop until a wall-clock time. Everyone stops at the same
  instant, so a short chant or wave at an event that keeps re-firing still
  lets people who arrive late catch a full cycle before it ends.
- **`Repeat`** — loop a fixed number of times (total, counting the first). The
  duration is implicit (N × one cycle). This is the rehearsed / closed-group tool
  (run the wave three times, a drill) and only stays in sync if everyone starts
  together.

Both take an optional `Coda` — the rest between cycles. Set **either or both**; if
you set both, whichever bound fires first stops the loop (handy as a safety cap,
e.g. "loop up to 10× but never past 6:20").

```
Title: One Voice
Start: 2026-03-15 2:00 PM
RepeatUntil: 2026-03-15 2:20 PM
Coda: 10

0:00  [countdown] Shout: our line here
```

```
Title: The Wave (x3)
Start: 2026-03-15 2:00 PM
Repeat: 3
Coda: 5

0:00  Left section, stand
0:04  Middle section, stand
0:08  Right section, stand
```

The repeat period is the span of your actions plus the coda. With `Coda: 0`, the
sequence needs at least two steps at different times (otherwise a cycle takes no time). Going live pre-renders
the whole run into the pocket-proof audio track and stops **exactly** on its bound —
even with the screen locked. Keep it tight on older phones: a long run is a large
audio file held in memory (roughly 3 MB per minute).

> **When can you go live?** Go Live opens **20 minutes before the first cue**. The
> pocket track covers everything from the moment you go live, so going live hours
> early would mean a huge file full of silence (and a drained battery). Earlier
> than that, the app tells you when Live opens — use Practice in the meantime.

## Timeline Actions

After the headers, add a blank line, then list your actions. Each line is a timestamp, a space, then the action text:

```
M:SS  Action text here
```

For events longer than an hour, use `H:MM:SS`:

```
0:00    Opening remarks
0:30    Start moving
1:15:00 Final gathering
```

Seconds can be one digit (`0:5` is 5 seconds) and minutes can run past 59 (`100:00` is 100 minutes in). Seconds, and the minutes in `H:MM:SS`, must be under 60: a line like `1:75` is not understood and is listed on the preview.

The timestamp is the offset from the event start time — `0:00` means "right when the event starts", `1:30` means "one minute and thirty seconds in."

## Tags (Optional)

Tags let you customize individual actions. There are four categories:

- **Styles** (`normal`, `emphasis`, `alert`) — change how the action looks on screen
- **Countdown** (`countdown`, `countdown:N`, `no-countdown`) — ascending countdown beeps in the final seconds before the action
- **Haptic** (`haptic:single`, `haptic:double`, `haptic:triple`) — vibration pattern on the phone
- **Notify** (`notify:N`, `no-notify`) — controls the "heads up" announcement before the action

Add `[tags]` **before** the action text to customize how it looks and feels:

```
0:30  [emphasis, countdown, haptic:triple] Wave right
```

### Style Tags

| Tag | What it does |
|-----|-------------|
| `normal` | Default blue style |
| `emphasis` | Gold/highlighted style |
| `alert` | Red/urgent style |

### Countdown Tags

| Tag | What it does |
|-----|-------------|
| `countdown` | Plays ascending countdown beeps before the action |
| `countdown:N` | Custom countdown duration (e.g. `countdown:3` plays 3 beeps) |
| `no-countdown` | Suppress countdown for this action |

### Notification Tags

| Tag | What it does |
|-----|-------------|
| `notify:N` | Override notice seconds for this action (e.g. `notify:10`) |
| `no-notify` | Suppress audio notice entirely for this action |

The `notify` and `no-notify` tags control the "heads up" announcement that plays before an action (e.g., "Get ready to wave left"). By default, a notice plays before each action. The timing is set by the `NotifyWindow` header (default: 10 seconds before).

Cues that land closer together than that lead share a single notice, announced before the first of them — otherwise the second cue's notice would fire on top of the first cue's trigger. With a resource pack installed, that shared notice is stitched from the pack's `prep-lead` clip ("Get ready to…") followed by each named cue's own clip, so the whole heads-up still plays in a pocket.

### Haptic Tags

| Tag | What it does |
|-----|-------------|
| `haptic:single` | Single vibration pulse |
| `haptic:double` | Double vibration pulse (default) |
| `haptic:triple` | Triple vibration pulse |

Note: Haptic works on Android. iOS does not support vibration from web apps.

### Mode Tags

| Tag | What it does |
|-----|-------------|
| `clip` | This step plays a recorded clip through the speaker (no cue-beep, no prep) |
| `cue` | This step uses cue mode (beeps + prompt a person) — overrides `Mode: clip` |

Use these to override the event's `Mode:` header on a single step, so one event
can mix human-cued steps and speaker-clip steps. See "Playback mode: cue vs clip"
above.

Combine multiple tags with commas: `[alert, countdown:3, haptic:triple]` or `[clip, haptic:triple]`

A bracket counts as tags only when every item in it is a tag from the lists above. Otherwise it stays part of the step text, with a note on the preview, so `0:10  [Sit down] Everyone sits` says "[Sit down] Everyone sits". A step with tags but no text (`0:20  [clip]`) is skipped and listed on the preview. Countdowns are capped at 10 seconds, and an unknown `haptic:` pattern uses `double`.

## Designing for Pockets

In real use, participants lock their phones and put them away — eyes on their surroundings, hands free. When an event goes live, Conductor pre-renders ("bakes") every beep, resource-pack voice cue, and typed cue text into one continuous audio track, so those cues are meant to keep playing with the screen off. Typed text is read by a built-in robot voice (an eSpeak-based voice bundled in the app, US English only), so it is baked just like the beeps and recordings. Locked-screen playback of that track is tested on iOS 18; the robot-voice lines specifically have not yet been tested on a locked phone.

What a participant actually hears:

| Cue | Screen on | Locked / pocketed |
|-----|-----------|-------------------|
| Countdown beeps | yes | yes |
| Trigger beep at the action moment | yes | yes |
| Resource-pack voice cues | yes | yes |
| "Get ready to…" notices stitched from pack clips (`prep-lead` + cue names) | yes | yes |
| Typed text read by the built-in robot voice (trigger word, clip lines with no recording, notices with no pack `prep-lead`) | yes | yes (same track; a locked-iPhone test of the robot voice is pending) |
| Phone's own speech — only used if the robot voice fails to load | yes | **no** |

What this means for your script:

- **Real events want recordings.** The robot voice is about being understood, not sounding natural; recordings sound much better. A text file cannot name a pack recording. To use recordings, build the event in the editor (record with the 🎤 buttons, then share your voice pack with your group) or write JSON with `pack` and `cue` on each step.
- **No pack? Keep it simple.** Every action still gets its countdown beeps, a trigger beep, and the robot voice reading your cue text. Keep the choreography simple enough that "beeps counting down, then the go beep" carries it — participants learn what each moment means from the briefing.
- **Briefing blocks matter more, not less.** The briefing is read before phones go into pockets. Put the action sequence, roles, and signals there (see below).
- Countdown and trigger beeps are generated by the app — a resource pack cannot replace them (see `RESOURCE_PACK_FORMAT.md`).

The bundled demo scripts are format showcases — they lean on typed text (read by the robot voice) so they work with nothing installed. Treat them as syntax examples; for a real event, recordings sound much better.

## Briefing Blocks

Add a `[BRIEFING]` section between the headers and the timeline to include persistent reference info displayed on screen during the event — role, exit route, rally point, and abort instructions. Use `[TIMELINE]` to mark where the timeline actions begin.

```
Title: Flash Mob at Central Park
Start: 2026-03-15 2:00 PM

[BRIEFING]
role:         Main group — all participants
exit:         Northeast corner, 5th and Main
exit_coords:  40.7829, -73.9654
rally:        Weston Park, near fountain
rally_coords: 40.7845, -73.9632
abort:        Open umbrella. Walk to exit. Do not run.
notes:        Wear blue shirt

[TIMELINE]
0:00  Get ready
0:30  [emphasis] Wave left
1:00  [alert, countdown] Jump!
```

### Briefing Keys

| Key | What it does |
|-----|-------------|
| `role` | Participant role (displayed prominently) |
| `event` | Event-level description or context |
| `exit` | Exit route description |
| `exit_coords` | GPS coordinates for exit (LAT, LNG) — adds a Navigate button |
| `rally` | Rally point description |
| `rally_coords` | GPS coordinates for rally (LAT, LNG) — adds a Navigate button |
| `abort` | Abort/emergency instructions |
| `notes` | Additional notes |

All keys are optional. If no `[BRIEFING]` section is present, the format works exactly as before.

Coordinates are decimal degrees written as `LAT, LNG` (for example `40.7829, -73.9654`). When they are valid, the app shows a **Navigate** button with the coordinates next to it. The button opens the device's map app with walking directions (Apple Maps on iOS, native map chooser on Android, Google Maps on desktop), and that map app receives the coordinates. If the coordinates are not valid, no button is shown.

The app opens whatever coordinates the event carries. A link without a password can be changed by anyone who passes it on, so participants should check the coordinates shown against what the organizer told them.

## Backward Compatibility

Tags placed **after** the action text still work but are deprecated:

```
# Old style (still works, but prefer the new style above)
0:30  Wave right  [emphasis, countdown]

# New style (preferred)
0:30  [emphasis, countdown] Wave right
```

## Comments and Blank Lines

- Lines starting with `#` are ignored (comments)
- Blank lines are ignored
- Lines that don't match any format are skipped. The app will still load, and the preview shows a gold notice with how many lines it did not understand and the first of them, plus any other notes (a tag it did not know, a header value it ignored).

## Loading Your Event

Two ways to get your text event into Conductor:

1. **Paste it** — Copy the text, paste it into the "Paste an event code or event text" field on the start screen, and tap **Load Event**
2. **Import a file** — Tap **Import Event File** and pick your `.txt` file

The app auto-detects the format. The same input field also accepts JSON events and compressed `v1_` event codes.

## Other Supported Formats

Besides the text format above, Conductor also accepts:

- **JSON** — Paste raw JSON with `title`, `startTime`, `timezone`, and `timeline` fields
- **Event codes** — The compressed `v1_` strings generated by the app's share features

All three formats work in the paste field, file import, and URL fragments.
