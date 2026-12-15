# Lighting controller

Lighting is a **dual-mode Node.js lighting application for one DMX universe**.
It works independently as an ambient lighting controller, or as a companion to
**[Tanda Forge](https://davidgoddard.github.io/tanda-forge/)** on the same computer. Rather than a prescriptive beat-synchronised
light show, it loosely reflects the music's intensity and changes in character
by modifying smooth colour transitions. A browser page controls the fixtures
manually, and an optional bridge coordinates ESP table lights. Tanda Forge also
notifies Lighting when a cortina plays, allowing the room to adopt selected
cortina colours to support **cabeceo** (making eye contact to invite a dance).

The controller can send the same DMX universe to one or both supported USB
adapter types:

- **Anyma/uDMX-compatible adapter** using USB control transfers. The usual USB
  identity is `16c0:05dc`.
- **FTDI Open DMX adapter** using a 250000-baud serial DMX stream. Select this by
  serial number where possible, or by device path.

When both adapters are connected, each frame is mirrored to both. If one output
disconnects, the controller continues on the other. Missing DMX outputs are retried every five seconds, including at startup. The
web controls and ESP bridge remain available while DMX is disconnected.

## Lighting behaviour

In normal operation every automatic fixture moves independently between random,
fully saturated hues. Transitions follow the shortest route around the colour
wheel and use the random duration range in `transitionSeconds`.

The optional virtual master periodically gathers the automatic fixtures onto a
shared hue and timing. It completes a random number of shared transitions and
then returns them to independent wandering. Configure this with `masterMode`.
Fixtures held at a static colour from the web page are not changed by normal or
master wandering. Entry uses a smooth random 2–5 second convergence onto the
shared hue. On exit, each fixture receives its own random destination and a
smooth 2–10 second departure; ordinary individual wandering begins only after
that departure completes. These ranges are configurable as
`masterMode.entryTransitionSeconds` and `masterMode.exitTransitionSeconds`.

## Two operating modes

![Standalone and Tanda Forge operating paths](docs/images/operating-modes.svg)

### 1. Standalone ambient lighting

With Tanda Forge absent, unavailable, stopped or paused, each automatic DMX
fixture continues **wandering**: choose a target hue and a random duration, move
smoothly towards it, then choose another target and duration. This runs at a
restrained baseline speed even without music. Fixtures can be manually held at a
static hue, paired to follow a leader, or selected in groups; the normal colour
wheel and **Resume wandering** commands operate independently of Tanda Forge.

### 2. Music-responsive lighting with Tanda Forge

When Tanda Forge plays a normal track on its main output, it sends playback
snapshots to `POST /api/playback`. Lighting analyses the whole track once and
uses the current playback position to evaluate the selected response for each
light. A fixture can continue ordinary ambient wandering or derive its colour
from full-range loudness, a frequency band, or a VU-style level meter. These
assignments are independent per fixture and can also be applied to a selected
group or pair.

When playback is paused, unavailable or between tracks, audio response becomes
inactive and the fixture's ordinary automatic wandering is shown again. The
wander clock continues underneath while audio colour is active, so it is ready
to resume without restarting its schedule. Static/manual colours,
lights-up/cortina, pairing and the global master brightness still take priority
over automatic music effects.

Audio colour fades in and out over `music.colourTransitionSeconds` (three
seconds by default). The handoff follows the shortest path around the colour
wheel, preventing a sudden jump when analysis becomes ready, playback stops,
or a song ends.

### How the analysis works (no trained model)

FFmpeg decodes a mono 11,025 Hz signal in a worker thread. A 2,048-point
windowed FFT is evaluated every 512 samples (about 46 ms). Noise-floor-adjusted
spectra supply spectral-flux onsets, lower-frequency energy, spectral
brightness and 12-bin chroma (pitch-class) features; short-time RMS supplies
energy. Smoothed differences over short and longer time windows produce
separate **rhythm, dynamics, harmony and timbre change** measurements.
Onset activity, locally contrasting attacks, an approximately five-second
energy **build** and combined **salience** are also measured. Feature traces
are sampled onto a 0.2-second grid for deterministic playback evaluation.

![From FFT-derived audio features to lighting behaviour](docs/images/audio-to-light.svg)

The features describe changes in the *recorded audio*, not identified notes,
singers, bars or formal musical phrases. The measurements are relative to the
recording and use heuristics; they are not reliable semantic music labels.
In particular, `harmony` is a chroma-change descriptor, not a chord
transcription, and `accent` is a locally prominent onset, not proof of a
musical downbeat. Historical noise and unusual recordings can affect results.

### Per-light colour-response modes

Select one or more lights, choose a mode in **Automatic colour response**, and
press **Apply to selected**. Audio response is rendered only while a normal
track has a ready analysis and the fixture is automatic; a manually held static
colour remains static. The modes are:

| Setting | Operation |
| --- | --- |
| **Audio off** | Uses ordinary slow random colour wandering. This is the standalone/default behavior. |
| **All** | Maps the whole-track loudness trace around the colour wheel. The chosen base colour occurs at the track's minimum, median and maximum loudness, with a complete reverse wheel between each pair of anchors. |
| **Bass** | Uses energy below 250 Hz and applies the same loudness-to-colour mapping around the chosen base colour. |
| **Middle** | Uses energy from 250 Hz to 2 kHz around the chosen base colour. |
| **Treble** | Uses energy above 2 kHz around the chosen base colour. |
| **VU** | Uses the unsmoothed short-time audio level as a classic meter: green at low level through yellow to red at peak level. Attack is smoothed over roughly 0.18 seconds and release decays over roughly 0.9 seconds. The base-colour choice is not used in this mode. |

All, Bass, Middle and Treble deliberately use smoothed traces so that their
colours flow rather than flicker. VU uses a separate unsmoothed trace so that
musical attacks remain visible. Levels are normalized to the current recording,
so the available colour range is useful for both quiet and loudly mastered
tracks; it is not an absolute sound-pressure meter or a live microphone input.

The full-range and band traces use a centred Gaussian whose standard deviation
is configured by `music.loudnessSmoothingSeconds` (`1.2` by default). Because
the kernel is centred, it incorporates future samples out to approximately
three times that value; the default therefore has a diminishing forward reach
of about 3.6 seconds. Lower values make the response more immediate and shorten
the apparent look-ahead; higher values anticipate over a longer interval and
produce broader, slower colour movement. `0` effectively disables this
smoothing. The setting is used during track analysis, so restart Lighting and
reload the track after changing it.

The chosen mode, frequency band and base hue are saved per fixture in the
active `config.json` and restored when Lighting restarts. Applying a setting to
a pair updates the whole pair so its behavior remains consistent if it is later
unpaired. Changing the selection shows the common assignment when all selected
leaders agree; a mixed selection is marked as mixed until a new setting is
applied.

### Track handoff and event priority

![Music, silence, cortina and next-track handoff](docs/images/track-handoff.svg)

- **Normal track:** each automatic fixture uses its saved Audio off, All,
  Bass, Middle, Treble or VU assignment, while static overrides remain untouched.
- **End / pause / unavailable analysis:** audio response becomes inactive and
  the underlying slow wandering is displayed again.
- **Next track:** Lighting analyses the new recording and evaluates each saved
  per-light response against that track's own loudness range.
- **Cortina:** Tanda Forge sends the separate lights-up notification, which
  takes priority over wandering and music cues. Each DMX fixture fades to its
  saved `lightsUpColour` (which may be different for every light). This brighter,
  stable state is intended to help dancers see one another for cabeceo. On
  lights-down the underlying normal lighting behaviour resumes.

### Optional ESP table lights

The ESP bridge controls a separate table-light group. In its **autonomous**
mode the table lights do their own colour wandering. During a shared/master
period, the bridge can switch them to **MASTER** colour control, and the
Lighting application supplies a common hue target and transition duration.
The table lights do not receive DMX brightness pulses or independent
per-fixture music journeys. Their master/wander state is controlled by the
bridge and may switch as a group; see [ESP table-lights bridge](#esp-table-lights-bridge)
for the actual protocol and authority rules. Cortina lights-up notifications
are forwarded to the bridge as well.

### Individual and master modes

In individual wandering mode, each fixture chooses and follows its own colour
target:

![Lighting web page showing fixtures in individual wandering mode, each with a different colour](docs/images/individual-wandering-mode.png)

In synchronised master mode, every automatic fixture follows the shared master
target and timing:

![Lighting web page showing fixtures synchronised in master mode with the same colour](docs/images/synchronised-master-mode.png)

The separate **lights up** state temporarily overrides all normal and static
colours. Each fixture fades to its own `lightsUpColour`; **lights down** fades
back into the normal behaviour that has continued underneath. The global
`lightsUp.fadeUpSeconds` and `lightsUp.fadeDownSeconds` settings control these
two fade times.

## Installation and startup

Requirements:

- Node.js 18 or newer.
- A supported USB DMX adapter for DMX fixtures (optional for table-light control).
- A valid `config.json` with non-overlapping fixture addresses.

Install and start:

```sh
npm install
npm start
```

To use a different configuration file:

```sh
node lighting.js path/to/config.json
```

The terminal reports the detected DMX output or outputs, the web address, and
the ESP bridge status. Press Ctrl-C for an orderly shutdown: the application
sends a blackout frame and closes its USB and serial devices.

## Web control page

While Lighting is running, open:

```text
http://localhost:8080
```

The server listens on all network interfaces, so another device on the same
network can use `http://<lighting-computer-address>:8080`. Change `webPort` if
port 8080 is already occupied.

The page provides:

- **Lights up / Lights down** in the top-right corner. This fades the DMX
  fixtures and also sends the state to the ESP bridge when connected.
- **ESP status**, showing whether the table-lights bridge is detected and
  whether it is supplying master or wandering targets.
- **Fixture selection** and **Select all**.
- A **colour wheel**. Moving it holds the selected fixtures at a static hue.
  When exactly one audio-responsive light (or one paired group) is selected,
  the wheel follows its live rendered hue without changing the stored base
  colour shown in the settings below. A right-aligned readout above the wheel
  shows its current energy as percentage points above or below the analysed
  median for that light's selected audio range.
- **Resume wandering**, which removes the static override from the selection.
- **Pair / add**, which makes selected fixtures follow one leader, and
  **Unpair**, which detaches selected members.
- **Cortina colour**, an RGB picker for the selected fixtures' lights-up colour.
  RGB permits pure white, warm white, or a calibrated colour for fixtures whose
  RGB white is unattractive.
- **Master brightness**, which affects every fixture in every mode. Fixtures
  with a brightness/dimmer channel receive this value directly; RGB-only
  fixtures have their RGB values scaled.
- **Automatic colour response**, which assigns Audio off, All, Bass, Middle,
  Treble or VU to the selected fixtures. For All and the three frequency bands,
  choose the base colour and whether increasing energy travels clockwise or
  counter-clockwise from that colour before pressing **Apply to selected**. The
  direction is saved separately for each fixture, so lights can react to the
  same audio range in opposite directions around the wheel regardless of their
  chosen base colours.
  VU always runs from green through yellow to red and therefore ignores the
  base colour and direction.
- A single **Apply to selection** button beneath these settings saves both the
  chosen operation and cortina colour to every selected DMX fixture.

Cortina colour is applied to **every explicitly selected DMX fixture** (paired
or not), without changing its pairing or wandering settings. The picker keeps
the colour chosen by the operator while selection changes; it does not replace
that colour with the first selected fixture's stored setting. Mixed selections
that include the table-light bridge apply to the DMX fixtures only. The saved
cortina colours are displayed when lights-up/cortina mode is active; saving a
colour does not replace normal wandering colours.

## Fixture and channel configuration

DMX addresses and channel offsets are one-based. Define a reusable physical
layout under `fixtureTypes`, then assign that type and a start address to each
entry in `fixtures`.

The supplied configuration contains two example layouts:

| Fixture type | Footprint | Channel mapping used by Lighting |
| --- | ---: | --- |
| `4ch-rgbw` | 4 channels | Red, green, blue; channel 4 (white) held at 0 |
| `8ch-dimmer-rgbw` | 8 channels | Master brightness, red, green, blue; channels 5–8 held at 0 |

These names describe the included fixture profiles, not hard-coded limits. A
fixture type declares its entire `channelCount`, mapped `channels`, and any
`fixedChannels`. Supported mapped roles are `red`, `green`, `blue`, and optional
`brightness`. Unmapped channels are sent as zero. Fixed channels are useful for
mode, strobe, or unused white channels that must stay at a known value.

Example fixtures:

```json
{
  "fixtureTypes": {
    "4ch-rgbw": {
      "channelCount": 4,
      "channels": { "red": 1, "green": 2, "blue": 3 },
      "fixedChannels": { "4": 0 }
    },
    "8ch-dimmer-rgbw": {
      "channelCount": 8,
      "channels": { "brightness": 1, "red": 2, "green": 3, "blue": 4 },
      "fixedChannels": { "5": 0, "6": 0, "7": 0, "8": 0 }
    }
  },
  "fixtures": [
    {
      "id": "floor-1",
      "name": "Floor light",
      "address": 1,
      "type": "4ch-rgbw",
      "lightsUpColour": { "red": 255, "green": 220, "blue": 170 }
    },
    {
      "id": "washer-1",
      "name": "Wall washer",
      "address": 11,
      "type": "8ch-dimmer-rgbw",
      "lightsUpColour": { "red": 255, "green": 255, "blue": 255 }
    }
  ]
}
```

`lightsUpColour` defaults to full RGB white if omitted. Hue plus brightness is
not sufficient for this setting: the normal hue wheel is fully saturated, while
white requires the RGB channels to be mixed together.

Ensure fixture footprints do not overlap and do not extend beyond DMX channel
512. For example, an eight-channel fixture beginning at address 121 occupies
channels 121–128.

## USB DMX adapters

### Anyma/uDMX

Configure the USB vendor and product IDs:

```json
"usb": {
  "vendorId": "0x16c0",
  "productId": "0x05dc"
}
```

Lighting finds this device through USB rather than through a serial device path.
Transfers are retried briefly before the output is treated as disconnected.
Low-speed uDMX hardware can be unreliable behind cascaded bus-powered hubs; use
a direct port or powered hub when possible.

### FTDI Open DMX

Enable the Open DMX output and identify it by serial number (preferred):

```json
"openDmx": {
  "enabled": true,
  "serialNumbers": ["BG00QGXZ", "B002K1F3"]
}
```

Either listed adapter can be used, including after unplugging and reconnecting.
If both are attached, the first matching enumerated port is selected; this is one
Open DMX output. The legacy `serialNumber` setting remains supported and can
also be combined with `serialNumbers`. An explicit serial selector never falls
back to an unrelated FTDI device.

Alternatively specify its operating-system device `path` (which takes priority). A serial number is
more stable because device paths can change after reconnection or reboot.

On macOS, USB identities and serial numbers can be inspected with:

```sh
system_profiler SPUSBDataType
```

Only one application can own an adapter at a time. Stop QLC+, FreeStyler, or any
other DMX program before starting Lighting.

## ESP table-lights bridge

The ESP table-lights bridge sketch is included at
`table-lights/DMX-bridge/tango_light_3_DMX_bridge/tango_light_3_DMX_bridge.ino`. It connects over USB serial and can rebroadcast lighting state to
ESP-NOW-connected table lights.

Lighting scans for the configured USB vendor ID (normally `1a86`) and opens the
bridge at 115200 baud. No machine-specific serial path is built in. If the
operating system does not report a vendor ID, Lighting accepts one unambiguous
USB serial candidate; an explicit `path` is only an optional installation-level
override. Configure or disable the bridge under `externalMaster`:

```json
"externalMaster": {
  "enabled": true,
  "vendorId": "0x1a86",
  "baudRate": 115200,
  "scanSeconds": 5
}
```

The bridge and Lighting exchange newline-delimited messages:

- Lighting sends `1` plus a newline for lights up and `0` plus a newline for
  lights down. The bridge can rebroadcast that state to the table lights.
- Lighting accepts `1`, `up`, or `lightsUp` as an incoming lights-up state and
  `0`, `down`, or `lightsDown` as lights down.
- The bridge can report an ESP-NOW colour target as
  `UDP: hue,durationMilliseconds,brightness,syncMode`.

When `syncMode` first becomes `true`, the bridge has entered master mode:
automatic DMX fixtures converge smoothly on the received hue over a random
2–5 second entry blend, and Lighting supplies that shared destination and
duration back to the table-light group with a `MASTER` command. Subsequent
destinations follow the shared, music-responsive master trajectory. When it
becomes `false`, each DMX fixture departs independently toward a random colour
over 2–10 seconds before normal wandering continues, while the table lights
return to their autonomous behaviour. Merely plugging in the bridge does not
force master mode: the indicator remains **awaiting data** until a valid `UDP:`
report arrives.

While connected, the bridge owns the master/wander decision, so Lighting's
timed local virtual-master scheduler is suspended. This authority is not a
permanent master session: each valid `syncMode` report can enter or leave
master mode. If the serial bridge disconnects, external authority is released
and local individual/master scheduling resumes. Static web-page colour
overrides remain in place.

The ESP indicator initially says **awaiting data** because connection alone does
not provide a colour target or master/wander state. It changes after a valid
bridge message arrives.

## Tanda Forge integration

Tanda Forge treats Lighting as an optional local companion service:

- Normal main-output tracks send versioned playback snapshots to
  `POST http://127.0.0.1:8080/api/playback`, including the source path, actual
  media position, duration, playback rate, transport state, session identity,
  and ordered sequence number.
- Playing snapshots arrive approximately every 750 ms and immediately on
  transport changes. Lighting extrapolates the position only while playing.
- Delivery is bounded and times out quickly; an unavailable Lighting process
  never delays audio playback.
- Headphone/cue playback is not published.

- When main-output cortina playback starts, Tanda Forge sends
  `POST http://127.0.0.1:8080/api/lights` with `{ "up": true }`.
- When the cortina pauses or finishes, or normal main playback takes over, it
  sends `{ "up": false }`.
- Lighting fades its DMX fixtures and forwards the same state to the ESP bridge,
  keeping DMX room lights and ESP-NOW table lights together.
- If Lighting is not running, Tanda Forge playback continues normally.

Both applications must be running on the same computer when using the default
localhost address, and Lighting must use port 8080. Restart both applications
after changing their integration code or configuration.

The `/api/lights` endpoint is also available to other local integrations. Send a
JSON body containing a Boolean `up` property.

## Audio / lighting timing calibration

Use **Open audio / lighting calibration** on the web control page to start a
gentle click every five seconds. Each click is paired with a full-brightness DMX
flash on every configured fixture, cycling red, green, and blue. Move the
delay slider until the flash coincides with the click heard through the DJ audio
path. The range is 0 to 4 seconds in 1 ms steps and delays the lighting relative
to the click.

The selected value is saved as `music.avDelayMs` and affects the overall
audio-to-lighting alignment. The separate accent pulse delay modifies only
brightness pulses; it does not retime colour events or compensate for the DSP
path. Stop the click track or leave the calibration page to restore normal DMX
rendering.

## Diagnostics and operational help

### Verify fixture addressing

Use diagnostic mode with a configuration containing exactly one fixture:

```sh
node lighting.js --diagnose
```

It holds blackout, isolated red, isolated green, isolated blue, and blackout for
four seconds each while printing the exact transmitted fixture channels. Use it
to confirm the start address, channel order, dimmer channel, and polarity before
enabling animation.

### No DMX output connected

- Confirm that at least one adapter is connected before startup.
- Check the uDMX vendor/product IDs or the FTDI serial number/path.
- Close other DMX software that may own the device.
- Try a direct USB port or powered hub.
- On macOS, inspect the hardware with `system_profiler SPUSBDataType`.

### DMX output stops or flickers

- Avoid an unpowered or cascaded USB hub, especially with uDMX hardware.
- Check USB and DMX cabling and termination.
- Reduce `fps` temporarily to determine whether the adapter or host cannot
  sustain the configured frame rate.
- If two adapters are enabled, read the terminal output to see which transport
  failed; the surviving transport continues. Disconnected outputs are retried
  every five seconds and receive the current lighting state after reconnecting.
- `LIBUSB_ERROR_NO_DEVICE` means the USB adapter became unavailable. The app
  keeps the web controls and ESP bridge running while retrying the adapter.
  The Lights panel displays the current DMX connection status.

### ESP not detected

- Confirm `externalMaster.enabled` is `true`.
- Check that the bridge's USB vendor ID matches `externalMaster.vendorId`.
- If the operating system omits USB identifiers, Lighting automatically uses a
  single unambiguous USB serial device. If several unidentified USB serial
  devices exist, `externalMaster.path` may be configured explicitly for that
  installation; no machine-specific device path is included by default.
- Confirm its firmware uses the configured baud rate and newline termination.
- Wait at least `scanSeconds` after connecting it; Lighting rescans while running.
- Check that no serial monitor has already opened the bridge port.

### Tanda Forge does not raise the lights

- Confirm the Lighting web page works at `http://127.0.0.1:8080` on the same
  computer as Tanda Forge.
- Test the web-page lights-up switch first; this separates Lighting/DMX/ESP
  problems from the Tanda Forge notification.
- Fully restart both applications after updating them.
- Ensure Tanda Forge is playing the cortina on its **main output**, not merely a
  headphone preview.
- Inspect the Tanda Forge developer console for
  `Could not notify the Lighting controller`.

### Web page is unavailable

- Confirm the terminal printed `Lighting controls: http://localhost:<port>`.
- Check `webPort` and use that same port in the browser.
- If controlling from another device, use the Lighting computer's LAN address
  rather than `localhost`, and allow the port through its firewall.

### Configuration errors

Lighting validates the configuration at startup and prints an actionable error
for invalid ranges, unknown fixture types, duplicated IDs, overlapping DMX
addresses, or fixtures extending past channel 512. Correct the reported entry
and restart the controller.

Run the JavaScript syntax checks without opening hardware:

```sh
npm run check
```

## Example hardware

The following third-party product photographs are included only as visual
examples. They are not project-owned images, endorsements, or purchasing
recommendations. Check that any hardware you use meets the USB and DMX
requirements described above.

### USB DMX adapter

A typical USB-to-DMX adapter with a three-pin XLR DMX connector:

![Example USB-to-DMX adapter with a USB plug and three-pin XLR connector](docs/images/example-usb-dmx-adapter.webp)

### Connection to a DMX light

An example of the kind of computer-to-fixture connection used in a small DMX
lighting setup:

![Example laptop running Lighting's wandering-mode controls while connected to a DMX lighting fixture](docs/images/example-dmx-fixture-connection-with-lighting-app.png)

### Table lights colour control

With the updated bridge firmware, a **Table lights** panel appears automatically
when the bridge reports its capabilities. Select its card (alone or alongside DMX
fixtures) and use the colour wheel to hold the whole wireless group at a hue.
**Resume wandering** restores the bridge's automatic sync/wander cycle. The table
lights' firmware does not need changing.

The bridge sends the held hue every 50 ms with a fresh 250 ms transition. It keeps
its normal automatic sequence running separately for unselected DMX fixtures.
The panel shows the requested group colour, not measured feedback from each light;
individual wandering colours cannot be displayed. Master brightness and custom
cortina RGB settings remain DMX-only. Global lights up/down still controls
the table lights' existing white override.

Select **Table lights** together with one or more DMX fixtures and click
**Pair / add** to make the wireless group follow a DMX leader. Existing DMX pairs
can be extended in the same way. Selecting either the tables or a DMX member then
controls the whole pair: the colour wheel holds their colour and **Resume
wandering** makes them follow the leader's automatic transitions. The app sends
the leader's current hue to the bridge at most every 50 ms, so the table lights
follow with a small smoothing delay rather than exact frame synchronisation.

**Unpair** on Table lights restores the bridge's automatic behaviour. If you
remove a DMX leader from a larger pair, the tables follow the remaining DMX
leader; removing the last DMX member releases the tables. Pairing is kept during
a bridge reconnect while the app runs, but is not saved across app restarts.
An orderly app shutdown releases paired tables back to automatic mode. This uses
the existing colour-control bridge firmware; no further upload is needed.

USB commands are newline-delimited: `STATIC <hue>` (0–359.999),
`MASTER <target-hue> <duration-ms>`, `WANDER`, `BRIDGE?`, and the existing
`1`/`0` lights-up/down commands. `MASTER` retains the original ESP-NOW payload
and lets Lighting supply a smooth music trajectory; `WANDER` releases that
override and restores autonomous sync-mode timing. The bridge responds
with `TABLE: {"static":true,"hue":120}` status reports. Existing `UDP:` reports
continue to describe the automatic sequence. Old bridge firmware remains usable
for automatic lighting but does not expose the new panel. A bridge reboot clears
the static override; reconnecting queries its current state.

To build in Arduino IDE, put the sketch in a folder named
`tango_light_3_DMX_bridge`, select your ESP8266 board/settings, and export the
compiled binary. Only upload to the bridge, not the table lights.

Run `node --test tests/bridge.test.mjs` to check serial capability detection,
static/wander commands, invalid selection handling, and disconnection without
opening real hardware.

### ESP32-C3 combined table-light and DMX bridge

See [firmware, wiring and setup instructions](table-lights/DMX-bridge/README-esp32-c3.md)
for the combined ESP-NOW and USB DMX bridge. Its wired and wireless outputs
mirror the same universe, alongside any connected uDMX adapter.

## Music lighting operation

Start with `node lighting.js`; no special music-renderer flag is required.
Tanda Forge supplies track and playback information, and Lighting pre-analyses
the recording before reporting the profile as ready. The web page shows the
current track-analysis state. `avDelayMs` shifts the evaluated playback position
to align visible response with delayed audio.

Only fixtures assigned an audio mode are driven by the analysed trace. Audio
off fixtures retain autonomous wandering, and static/manual fixtures retain
their held colour. Pair followers use their leader's assignment. Lights up,
cortina colour and master brightness are applied after the normal or audio
colour has been selected, so those controls retain priority.

Changing a fixture's response rebuilds the lightweight colour mapping from the
already analysed profile. A newly added analysis trace, such as the unsmoothed
VU trace, requires restarting Lighting and reloading the track once; subsequent
mode changes do not decode the audio again.

### Diagnosing lights that go dark after Lights Up

The Lights Up switch is persistent: when enabled, the fade level should reach `1`
and every fixture's `finalRgb` should equal its configured `lightsUpColour`
(subject to the master-brightness setting). It must **not** turn off after a timer.

If fixtures unexpectedly go black, open `http://localhost:8080/api/state`
while they are dark and inspect:

- `lightsUp`: whether the controller still considers the cortina state active.
- `lightsUpFadeLevel`: the actual fade state, reaching `1` after the configured fade-up time.
- `lightsUpLastCommand`: the last **state-changing** request, including `source`
  (`web /api/lights` or `ESP32 bridge serial`) and wall-clock timestamp.
- `fixtures[0].finalRgb`, `finalBrightness` and `lightsUpColour`: whether the
  controller is still calculating nonzero DMX channel values.
- `dmx.connected` and `dmx.outputs`: what transport is currently active.

If `lightsUp` becomes `false`, inspect the logged `Lights down from ...` line
and the origin reported by `lightsUpLastCommand`. If `lightsUp` remains `true`,
`lightsUpFadeLevel` is `1` and fixture RGB values are nonzero, investigate
physical DMX output, the bridge and the fixture independently; changing music
thresholds will not solve that output-layer failure. The diagnostics report
software-calculated channels, not an independent measurement of DMX on the wire.

## Start Lighting when a USB device is connected on macOS

The included lightweight watcher can run in the background and start Lighting
when it finds a configured uDMX, Open DMX or ESP32 device. Once started, Lighting
keeps running if the device is unplugged, allowing it to reconnect or use another
output without losing the web controls. The watcher never starts a second copy.

First install the dependencies normally and find the absolute path to Node.js:

```sh
npm install
command -v node
```

Create `~/Library/LaunchAgents/com.local.lighting.plist` with the following
contents. Replace both example paths with the output from `command -v node` and
the absolute path to this repository. Do not use `~` in the plist.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.local.lighting</string>

  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>/absolute/path/to/Lighting/scripts/mac-usb-watcher.mjs</string>
    <string>/absolute/path/to/Lighting/config.json</string>
  </array>

  <key>WorkingDirectory</key>
  <string>/absolute/path/to/Lighting</string>

  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>

  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>

  <key>StandardOutPath</key>
  <string>/tmp/lighting.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/lighting-error.log</string>
</dict>
</plist>
```

Load the agent without rebooting:

```sh
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.local.lighting.plist
```

After changing the application code, restart the loaded agent and its Lighting
process so that it uses the new code:

```sh
launchctl kickstart -k "gui/$(id -u)/com.local.lighting"
```

Lighting runs directly from this repository, so no rebuild is required. If a
supported DMX device is connected, the updated application starts immediately;
otherwise the watcher waits until one is connected. Reload
`http://localhost:8080` in the browser after restarting. To follow the startup
output and errors, run:

```sh
tail -f /tmp/lighting.log /tmp/lighting-error.log
```

The `EnvironmentVariables` entry in the plist makes Homebrew-installed tools
available to Lighting when it is started by macOS. In particular, music
analysis requires `ffmpeg`. If the dashboard reports
`Cannot launch ffmpeg: spawn ffmpeg ENOENT`, confirm that it is installed with
`command -v ffmpeg`, ensure its directory is included in the plist's `PATH`,
then reload the LaunchAgent using `bootout` and `bootstrap` as shown below.

The watcher now starts at login but Lighting itself starts only after a matching
device is present. It reads the uDMX IDs, ESP32 vendor ID, Open DMX paths and
Open DMX serial numbers from the selected configuration file; ESP32-C3 native
USB vendor `303a` is also recognised. Visit `http://localhost:8080` after
connecting a device. To inspect startup or USB connection problems, read
`/tmp/lighting.log` and `/tmp/lighting-error.log`.

For a quick foreground test before loading the LaunchAgent, run:

```sh
npm run watch:usb
```

To stop the agent and disable automatic startup:

```sh
launchctl bootout "gui/$(id -u)" ~/Library/LaunchAgents/com.local.lighting.plist
```

Stopping the LaunchAgent also sends a normal termination signal to Lighting so
it can send its blackout frame and close the USB devices. Stop any manually
started copy before loading the LaunchAgent because USB and serial devices can
normally be opened by only one process.
