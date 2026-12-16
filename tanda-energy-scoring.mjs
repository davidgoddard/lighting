/** Standalone Tanda Forge-compatible fixed energy scorer. */
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function featureValue(power, feature) {
  if (feature.transform === "p90-minus-p10") {
    const hi = power[feature.p90Index], lo = power[feature.p10Index];
    return Number.isFinite(hi) && Number.isFinite(lo) ? hi - lo : NaN;
  }
  return power[feature.index];
}

function rawDimension(response, calibration, dimension) {
  const power = response.diagnostics.power;
  let raw = dimension === "kinetic"
    ? calibration.tempo.weight * clamp(
        ((response.reportedBpm ?? calibration.tempo.fallbackBpm) - calibration.tempo.centreBpm) /
          calibration.tempo.divisor,
        ...calibration.tempo.clip,
      )
    : 0;
  for (const feature of calibration.dimensions[dimension].features) {
    const value = featureValue(power, feature);
    if (!Number.isFinite(value)) return null;
    raw += feature.weight * clamp(
      (value - feature.centre) / feature.spread,
      ...calibration.featureNormalisation.clip,
    );
  }
  return raw;
}

/** Returns { kinetic, expressive }, or null for unusable/incompatible diagnostics. */
export function scoreTandaEnergy(response, calibration) {
  const expected = calibration?.algorithm;
  const power = response?.diagnostics?.power;
  if (!expected || response?.schema !== expected.diagnosticSchemaVersion ||
      response?.engineVersion !== expected.engineVersion ||
      response?.modelVersion !== expected.modelVersion ||
      response?.policy !== expected.enginePolicy ||
      response?.candidate !== expected.engineCandidate ||
      response?.diagnostics?.observable !== true ||
      response?.diagnostics?.acousticOK !== true ||
      !Array.isArray(power) || power.length < expected.minimumPowerLength ||
      (response.reportedBpm !== null && response.reportedBpm !== undefined &&
        (!Number.isFinite(response.reportedBpm) || response.reportedBpm <= 0))) return null;
  const rawKinetic = rawDimension(response, calibration, "kinetic");
  const rawExpressive = rawDimension(response, calibration, "expressive");
  if (rawKinetic === null || rawExpressive === null) return null;
  const scale = (raw, parameters) => clamp(
    calibration.finalScaling.midpoint + calibration.finalScaling.multiplier *
      (raw - parameters.centre) / parameters.spread,
    ...calibration.finalScaling.clip,
  );
  return {
    kinetic: scale(rawKinetic, calibration.dimensions.kinetic.rawScale),
    expressive: scale(rawExpressive, calibration.dimensions.expressive.rawScale),
  };
}

export default scoreTandaEnergy;
