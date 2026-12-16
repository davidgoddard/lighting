# Musical Wander

Musical Wander is the music-responsive director for Lighting's DMX fixtures and their on-screen emulation. It preserves normal ambient wandering, manual control, pairing, cortina colour, master brightness, AV calibration, USB/DMX output and the existing optional table-light bridge.

## Upgrade the original Git checkout

Stop Lighting (and unload its LaunchAgent if running as a daemon). Extract the full release ZIP into the root of the existing Lighting checkout, not a subdirectory. It includes source, tests, firmware/reference assets, documentation and an example configuration, but excludes `.git`, `node_modules`, `config.json` and runtime data. Existing local fixture assignments and settings are retained. Review `git status` and `git diff` before committing. If you already have a `preview-config.json`, back it up before extraction because the release includes a generic preview configuration.

Run `npm ci`, then configure the optional Tango Audio Engine as described in [ENGINE-ENERGY.md](ENGINE-ENERGY.md). Start with `npm start`. Open http://localhost:8080. Select the desired DMX fixtures, choose **Follow music**, apply the operation, and resume wandering if they are held at a static colour.

For a fresh installation, copy `config.example.json` to `config.json` and configure your fixtures and hardware. FFmpeg is required for audio analysis. The supplied example has Open DMX disabled until configured; set the serial/path and enable it if needed.

## Controls

- Energy source: Automatic (use supplied scores first, otherwise local engine), Local Tango Audio Engine, or Manual overrides. If automatic analysis cannot supply scores, the manual sliders are fallbacks. No database connection is needed.
- Kinetic: nominal palette pace based on a 60° journey and the kinetic transition range. Higher kinetic scores increase the ordinary angular rate.
- Expressive: strength of the activity-driven clock variation within a track.
- Expressive sensitivity (0–2): amplifies that contrast. At zero the base clock is steady. At maximum the base multiplier is bounded between 0.12 and 3.5, depending on local activity. A sustained activity contour and its rise or fall shape musical phrases, even without a detected build peak.
- Pulse sensitivity (0–2): independent exceptional-onset sensitivity. Zero disables pulse interventions. Selected attacks in runs of four or more near-equally spaced events become smooth momentum pushes rather than full arrivals, except for unusually strong outliers. Their raised-cosine speed boost peaks near the pulse, scales with pulse sensitivity (up to 65%), and the total clock is capped at 4×. Other selected attacks are the arrival time of a seeded random 45–100° palette movement in either direction over the preceding 1.5 seconds, with eased acceleration and deceleration. Attacks within the first 1.5 seconds are skipped; selected attacks are at least 3.2 seconds apart, favouring the stronger candidate.

The fixtures share a slowly evolving colour palette, choosing nearby 35–85° destinations at a bounded ordinary angular rate. Random targets determine distance and direction, not acceleration; the palette moves at the live clock rate, with brief half-cosine braking and restarting only at actual reversals. Each fixture has a seeded, independently moving hue variation (at most 42° from the palette centre). The ordinary musical clock slows smoothly to a stop before the accent approach, remains stopped throughout the approach, and arrives at zero velocity on the accent. There is no fixed dwell. A half-cosine recovery starts immediately and restores the current activity-driven rate. Recovery advances with the musical clock: roughly 0.55 seconds at maximum clock speed, 1.25 seconds at normal speed, or up to 3 seconds at the slowest speed. The target speed and recovery progress respond to activity changes during the release. A subsequent accent can interrupt the recovery smoothly. This gives an impression of stillness without a timed hold. Pulse sensitivity remains independent of expressive sensitivity; a zero pulse setting removes these interventions entirely. Changing energy settings can cause a one-off colour change as the deterministic journey is rebuilt. Playback position determines the colour journey, including when seeking. The normal audio handoff blend and AV delay still apply.

The former loudness-wheel, frequency-band, VU, base colour and direction controls are no longer active. Legacy configuration fields are ignored; existing audio-enabled fixtures are migrated to Follow music. Cortina colour and operation are applied separately. The old loudness implementation and tests are retained as reference only. Historical design specifications may describe earlier behaviour.

## Preview without hardware

Run `npm run preview` and open http://localhost:8080/preview. Upload a local recording and play it; manual energy controls let you test the director without Tanda Forge or the engine. The full dashboard is also available at `/` and provides the energy source selector. Preview uses a separate config and never opens USB/serial devices. Stop the normal service before starting preview; both default to port 8080. Audio uploads are temporary. Node 18+ and FFmpeg are required, no native dependencies are needed in preview.

## Energy integration

Tanda Forge's existing playback snapshots supply the audio path and position. Optional kineticEnergy and expressiveEnergy fields are accepted but not required. Lighting independently invokes Tango Audio Engine 0.52.0 (model 050-native-candidate-1, schema 1, policy cap-5, candidate math-fusion) if configured and required. The fixed calibration is derived from 3,621 recordings and contains aggregate parameters only. Analysis runs without blocking the lighting loop, with a bounded in-memory cache. There is no Tanda Forge database access or mandatory Tanda Forge code change. See [engine setup](ENGINE-ENERGY.md) and [calibration report](tanda-energy-calibration-report.md).

## Verification

Run `npm run check` and `npm test`. Tests use the bundled example configuration rather than the local configuration. The ambient update replaces the music-responsive director rather than adding a mode. It changes no audio analysis, calibration, hardware or transport code. Regression tests cover palette coherence, bounded ordinary movement, steady ordinary velocity, recurring-pulse momentum, exceptional outliers, sustained activity, timed accent arrivals, adaptive sinusoidal recovery, close-pulse consolidation, continuity and deterministic seeking. Physical DMX hardware and the macOS analyser are not tested in the Linux build environment.
