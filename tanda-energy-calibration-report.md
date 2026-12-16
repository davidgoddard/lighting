# Tanda energy calibration extraction

## Outcome

This package reproduces the current production Tanda Forge `engine-dual-v1` kinetic and expressive energy scorer with a fixed calibration derived from 3,621 stored whole-track diagnostic responses. No audio was reanalysed and the live database was opened read-only.

The database did **not** contain the stated `energy_calibration_runs` or `track_energy_analysis` tables. Its only energy table was `energy_scores`; raw diagnostic responses were persisted in `tracks.style_engine_result`. Consequently there was no completed calibration-run record to select. The effective/latest calibration was reconstructed exactly from all diagnostics used by the production scorer. All stored engine scores share the computation timestamp 2026-12-15T15:16:18.774Z.

## Provenance and versions

- Algorithm/method: `engine-dual-v1`
- Tango Audio Engine: `0.52.0`
- Diagnostic response schema: `1`
- Model: `050-native-candidate-1`
- Policy/candidate expected by Tanda Forge: `cap-5` / `math-fusion`
- Calibration population: 3,621 valid stored analyses
- Calibration date (score computation): 2026-12-15T15:16:18.774Z
- Extraction date: 2026-12-16T16:24:49.079Z

The distributable JSON contains aggregate calibration statistics only: no track IDs, titles, paths, or individual measurements.

## Algorithm

For each feature, the centre is the population median. The deviation is the population median absolute deviation (MAD), and `spread = 1.4826 × MAD`; a zero spread falls back to 1. Each normalized feature value is `clamp((value − centre) / spread, −3, 3)`.

Kinetic tempo contribution is `0.08 × clamp(((reportedBpm ?? 90) − 90) / 25, −2, 2)`. The remaining kinetic raw score and the expressive raw score are weighted sums below.

Each dimension's final population centre and spread use the same median/1.4826-MAD rule over raw scores. Final output is `clamp(50 + 20 × (raw − centre) / spread, 0, 100)`.

### Kinetic features

| Diagnostic feature | Power index | Transform | Weight | Median | MAD | Scaled deviation |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| `power.pulseExcessOn.mean` | 83 | identity | 0.38 | 0.324495434455623 | 0.029350929811875 | 0.0435156885390859 |
| `power.repeat.mean` | 89 | identity | 0.27 | 0.750302359089097 | 0.0485551339224866 | 0.0719878415534786 |
| `power.anticipation.mean` | 4 | identity | 0.17 | 0.240707361632412 | 0.0125420617852774 | 0.0185948608028523 |
| `power.bassPulseModulation.mean` | 26 | identity | 0.1 | 0.880580346568149 | 0.041629961677596 | 0.0617205811832039 |

Raw-score centre: -0.0861195374617184; MAD: 0.314082721020827; spread: 0.465659042185478.

### Expressive features

| Diagnostic feature | Power index/indices | Transform | Weight | Median | MAD | Scaled deviation |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| `power.activitySpread` | 3 | identity | 0.28 | 0.72193366940892 | 0.151185593354077 | 0.224147760706755 |
| `power.beatCv.mean` | 35 | identity | 0.18 | 0.645834052164173 | 0.106137815862516 | 0.157359925797766 |
| `power.bassCv.mean` | 17 | identity | 0.12 | 0.917479218852033 | 0.126060096229618 | 0.186896698670032 |
| `power.periodVariation` | 82 | identity | 0.12 | 0.36666628304786 | 0.0635045127756638 | 0.0941517906411991 |
| `power.pulseModulation.range` | 88 − 87 | p90-minus-p10 | 0.1 | 0.300348234990201 | 0.0631341987678682 | 0.0936027630932414 |
| `power.anticipation.range` | 6 − 5 | p90-minus-p10 | 0.08 | 0.145070637975519 | 0.0425657983568638 | 0.0631080526438863 |
| `power.repeat.range` | 91 − 90 | p90-minus-p10 | 0.07 | 0.288174140941467 | 0.0786108012567094 | 0.116548373943197 |
| `power.tripleContrast.mean` | 130 | identity | 0.05 | -0.0862255862634274 | 0.0260803092313289 | 0.0386666664663683 |

Range features subtract the named p10 array element from the p90 element. Raw-score centre: 0.040212062356427; MAD: 0.343214187046169; spread: 0.508849353714651.

## Invalid and missing input

Production Tanda Forge excludes a response unless diagnostics are observable, acoustically valid, `power` is an array, and it has at least 133 values. A missing/null `reportedBpm` uses 90 BPM. The production code does not explicitly guard non-finite selected power values; the standalone module fails safely with `null` for any missing/non-finite selected feature and also rejects incompatible schema, engine, or model versions. It returns `null` rather than manufacturing a low score.

## Independent validation

The extracted parameters were applied independently to all 3,621 non-overridden `engine-dual-v1` rows and compared with the stored scores:

| Dimension | Tracks | Mean absolute error | Maximum absolute error |
| --- | ---: | ---: | ---: |
| Kinetic | 3621 | 0.000000e+0 | 0.000000e+0 |
| Expressive | 3621 | 0.000000e+0 | 0.000000e+0 |

There were no `user-%` manual overrides in the live database. Validating the complete eligible population is stronger than a representative subset.

## Usage and limitations

Import `scoreTandaEnergy` from `tanda-energy-scoring.mjs`, parse the calibration JSON, and pass the complete Tango Audio Engine diagnostic response. The fixed reference is collection-specific by design: scores remain comparable across Lighting installations but will not automatically adapt to a user's library. Compatibility is deliberately strict because diagnostic array indices are schema/model-dependent.
