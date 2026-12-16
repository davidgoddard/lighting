# Automatic energy scores from Tango Audio Engine

This integration is included in the full Lighting release. Stop Lighting before changing the configuration. Keep your existing `config.json`; for a new installation, copy `config.example.json` first.

## Configure once

Download the compatible Tango Audio Engine executable for your platform. This calibration requires engine 0.52.0, model 050-native-candidate-1, diagnostic schema 1, policy cap-5 and candidate math-fusion. FFmpeg must be available to the engine. From the Lighting directory, run:

```sh
node scripts/configure-tango-engine.mjs '/absolute/path/to/tango-audio-engine'
```

The script checks executable permission and the engine version and writes the local `tangoAudioEngine` property to `config.json`, preserving other configuration values. Run only while Lighting is stopped. Alternatively, set `TANGO_AUDIO_ENGINE` in the startup environment (this overrides the config); without either setting, Lighting tries `tango-audio-engine` on PATH. `TANDA_FFMPEG` can specify FFmpeg explicitly if needed.

Start Lighting with `npm start`, refresh the dashboard, and play music in Tanda Forge. Select **Automatic (track, then local engine)** or **Local Tango Audio Engine** in the Energy scores selector and apply the settings. The second option is useful to confirm the local engine works independently of supplied track scores. Manual overrides bypass the analyser. The local analyser runs asynchronously for the current recording, using existing playback notifications. The dashboard reports its state and whether the scores came from the track, local engine or manual fallback. No database access or energy extension is required. A missing or incompatible analyser, invalid diagnostics, or an analysis timeout leaves Lighting operating with available scores or manual fallback values. Scores are cached in memory (up to 256 audio file identities) for the current Lighting process; restarting clears the cache.

The supplied calibration and scorer are based on aggregate statistics from 3,621 stored whole-track analyses. The supplied report describes exact reproduction of the original scores, but no audio files or track data are included. The existing musical clock, pulse detector, anticipatory 90–180 degree movements and fixture configuration remain intact. The initial fallback scores may be used until local analysis finishes; the director then rebuilds for the returned scores. No live hardware or macOS engine execution was tested here. See `tanda-energy-calibration-report.md` for provenance and compatibility.
