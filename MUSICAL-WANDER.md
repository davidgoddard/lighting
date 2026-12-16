# Musical Wander

Musical Wander is the music-responsive director for Lighting's DMX fixtures and their on-screen emulation. It preserves normal ambient wandering, manual control, pairing, cortina colour, master brightness, AV calibration, USB/DMX output and the existing optional table-light bridge.

## Upgrade the original Git checkout

Stop Lighting (and unload its LaunchAgent if running as a daemon). Extract the full release ZIP into the root of the existing Lighting checkout, not a subdirectory. It includes source, tests, firmware/reference assets, documentation and an example configuration, but excludes `.git`, `node_modules`, `config.json` and runtime data. Existing local fixture assignments and settings are retained. Review `git status` and `git diff` before committing. If you already have a `preview-config.json`, back it up before extraction because the release includes a generic preview configuration.

Run `npm ci`, then configure the optional Tango Audio Engine as described in [ENGINE-ENERGY.md](ENGINE-ENERGY.md). Start with `npm start`. Open http://localhost:8080. Select the desired DMX fixtures, choose **Follow music**, apply the operation, and resume wandering if they are held at a static colour.

For a fresh installation, copy `config.example.json` to `config.json` and configure your fixtures and hardware. FFmpeg is required for audio analysis. The supplied example has Open DMX disabled until configured; set the serial/path and enable it if needed.

## Controls

- Energy source: Automatic (use supplied scores first, otherwise local engine), Local Tango Audio Engine, or Manual overrides. If automatic analysis cannot supply scores, the manual sliders are fallbacks. No database connection is needed.
- Kinetic: nominal colour transition duration, ranging geometrically from 35–60 seconds at 0 to 3–8 seconds at 100.
- Expressive: strength of the activity-driven clock variation within a track.
- Expressive sensitivity (0–2): amplifies that contrast. At zero the clock is steady. At maximum the multiplier is bounded between 0.05 and 6, depending on local activity.
- Pulse sensitivity (0–2): independent exceptional-onset sensitivity. Zero disables pulse interventions. The detected attack is the arrival time of a seeded random 90–180° hue movement in either direction over the preceding 350 ms.

Each fixture has its own seeded random hue journey. The musical clock and pulse movements are shared, so they respond together without having to display the same colour. The activity-driven clock and the pulse intervention are separate. Changing energy settings can cause a one-off colour change as the deterministic journey is rebuilt. Playback position determines the colour journey, including when seeking. The normal audio handoff blend and AV delay still apply.

The former loudness-wheel, frequency-band, VU, base colour and direction controls are no longer active. Legacy configuration fields are ignored; existing audio-enabled fixtures are migrated to Follow music. Cortina colour and operation are applied separately. The old loudness implementation and tests are retained as reference only. Historical design specifications may describe earlier behaviour.

## Preview without hardware

Run `npm run preview` and open http://localhost:8080/preview. Upload a local recording and play it; manual energy controls let you test the director without Tanda Forge or the engine. The full dashboard is also available at `/` and provides the energy source selector. Preview uses a separate config and never opens USB/serial devices. Stop the normal service before starting preview; both default to port 8080. Audio uploads are temporary. Node 18+ and FFmpeg are required, no native dependencies are needed in preview.

## Energy integration

Tanda Forge's existing playback snapshots supply the audio path and position. Optional kineticEnergy and expressiveEnergy fields are accepted but not required. Lighting independently invokes Tango Audio Engine 0.52.0 (model 050-native-candidate-1, schema 1, policy cap-5, candidate math-fusion) if configured and required. The fixed calibration is derived from 3,621 recordings and contains aggregate parameters only. Analysis runs without blocking the lighting loop, with a bounded in-memory cache. There is no Tanda Forge database access or mandatory Tanda Forge code change. See [engine setup](ENGINE-ENERGY.md) and [calibration report](tanda-energy-calibration-report.md).

## Verification

Run `npm run check` and `npm test`. Tests use the bundled example configuration rather than the local configuration. The full release was assembled from the original Musical Wander build and every successive update through the Tango Engine integration. Physical DMX hardware and the macOS analyser are not tested in the Linux build environment.
