import { selectUnusualPulses, createPulseMotion } from "./unusual-pulses.mjs";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrap = hue => ((hue % 360) + 360) % 360;
const score = (value, fallback = 50) => Number.isFinite(value) ? clamp(value, 0, 100) : fallback;
const quantile = (values, q) => {
  const sorted = [...values].sort((a,b) => a-b);
  if (!sorted.length) return 0;
  const x = (sorted.length-1)*q, i = Math.floor(x);
  return sorted[i] + (sorted[Math.min(i+1, sorted.length-1)]-sorted[i])*(x-i);
};
function seededRandom(seed) {
  let state = 2166136261;
  for (const ch of String(seed)) state = Math.imul(state ^ ch.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export function transitionRange(kinetic) {
  const k = score(kinetic)/100;
  return { min: 35 * (3/35)**k, max: 60 * (8/60)**k };
}
// Use onset activity (not loudness) to shape phrase-level motion. The
// analyser has already smoothed activity, so no long second smoothing pass.
// The contrast is measured relative to this recording, with a minimum span
// and a deadband to avoid amplifying tiny fluctuations in steady passages.
export function createMusicalClock(profile, expressive, sensitivity = 1) {
  const step = Number.isFinite(profile.samplePeriod) && profile.samplePeriod > 0 ? profile.samplePeriod : .2;
  const duration = Math.max(0, Number(profile.duration) || 0);
  const count = Math.max(2, Math.ceil(duration / step) + 1);
  const read = source => Array.from({length:count}, (_,i) => {
    const v = source?.[Math.min(i,source.length-1)];
    return Number.isFinite(v) ? clamp(v,0,1) : .5;
  });
  const energy = read(profile.traces?.energy);
  const activitySource = profile.traces?.activity?.length ? 'activity' : 'energy fallback';
  const values = activitySource === 'activity' ? read(profile.traces.activity) : energy;
  const median = quantile(energy,.5), activityMedian = quantile(values,.5);
  const lower = Math.max(.10,activityMedian-quantile(values,.10));
  const upper = Math.max(.10,quantile(values,.90)-activityMedian);
  const gain = score(expressive)/100 * clamp(sensitivity, 0, 2);
  const times = new Float64Array(count), rates = new Float64Array(count);
  for(let i=0;i<count;i++) {
    const delta = values[i]-activityMedian;
    const span = delta < 0 ? lower : upper;
    const contrast = Math.sign(delta)*clamp((Math.abs(delta)-.015)/(span-.015),0,1);
    // At full expression and 1× sensitivity: .2× to 4×. At 2×:
    // up to .05× to 6×. Zero expression or sensitivity means 1×.
    rates[i] = clamp(Math.exp(gain*contrast*(contrast<0?Math.log(5):Math.log(4))),.05,6);
    if(i) times[i]=times[i-1]+step*(rates[i-1]+rates[i])/2;
  }
  return { duration, median, activityMedian, activitySource, total: sample(duration).clock, sample };
  function sample(position) {
    const time = clamp(Number(position)||0,0,duration);
    const x = Math.min(count-1,time/step), i=Math.floor(x), j=Math.min(count-1,i+1), f=x-i;
    return {time, clock: times[i] + step*(rates[i]*f + (rates[j]-rates[i])*f*f/2),
      speed: rates[i]+(rates[j]-rates[i])*f, energy: energy[i]+(energy[j]-energy[i])*f,
      activity: values[i]+(values[j]-values[i])*f};
  }
}
function makeJourney(seed, range, maxClock) {
  const random = seededRandom(seed);
  const segments = [];
  // Independent seed keeps the existing transition sequence and timing intact.
  let start=0, from=360*seededRandom(`${seed}:initial-hue`)();
  do {
    // A minimum angular distance avoids visually trivial targets. Both travel
    // directions remain possible.
    const distance = (random()<.5 ? -1 : 1) * (35+145*random());
    const seconds = range.min + (range.max-range.min)*random();
    segments.push({start,end:start+seconds,from,distance,seconds});
    from=wrap(from+distance); start+=seconds;
  } while(start <= maxClock);
  return clock => {
    let low=0, high=segments.length-1;
    while(low<high) {const mid=(low+high)>>1; if(clock>=segments[mid].end) low=mid+1; else high=mid;}
    const seg=segments[low], progress=clamp((clock-seg.start)/seg.seconds,0,1);
    return {hue:wrap(seg.from+seg.distance*progress), target:wrap(seg.from+seg.distance), progress, remaining:Math.max(0,seg.end-clock)};
  };
}
export function resolveEnergyScores(event = {}, config = {}, local = null) {
  const automatic = config.energySource !== 'manual';
  const preferTrack = automatic && config.energySource !== 'local';
  const pick = (track, estimate, fallback) => preferTrack && Number.isFinite(track)
    ? [score(track), 'track'] : automatic && Number.isFinite(estimate)
      ? [score(estimate), 'local engine'] : [score(fallback), automatic ? 'manual fallback' : 'manual'];
  const [kinetic, kineticSource] = pick(event?.kineticEnergy, local?.kinetic, config.kineticEnergy);
  const [expressive, expressiveSource] = pick(event?.expressiveEnergy, local?.expressive, config.expressiveEnergy);
  return { kinetic, expressive, kineticSource, expressiveSource };
}
export function createMusicalColourDirector(profile, config = {}, fixtureIds = []) {
  const kinetic=score(config.kineticEnergy), expressive=score(config.expressiveEnergy);
  const range=transitionRange(kinetic), clock=createMusicalClock(profile,expressive,config.expressiveSensitivity ?? 1);
  const pulses=selectUnusualPulses(profile.pulseCandidates, 100, config.pulseSensitivity ?? 2, profile.duration);
  const seed=config.seed ?? 'musical-wander';
  const pulseMotion=createPulseMotion(pulses,[90,180],.35,seededRandom(`${seed}:pulse-directions`));
  const master=makeJourney(`${seed}:master`,range,clock.total);
  const journeys=Object.fromEntries(fixtureIds.map(id=>[id,makeJourney(`${seed}:${id}`,range,clock.total)]));
  return position=>{
    const {time,clock:elapsed,speed,energy,activity}=clock.sample(position);
    const pulse=pulseMotion(time);
    const primary=master(elapsed), fixtureHues={}, fixtureTargets={}, fixtureProgress={}, fixtureRemaining={}, fixtureEnergyVsMedian={};
    for(const id of fixtureIds) {
      const j=journeys[id](elapsed);
      fixtureHues[id]=wrap(j.hue+pulse.offset);
      fixtureTargets[id]=wrap(j.target+pulse.offset);
      fixtureProgress[id]=j.progress;
      fixtureRemaining[id]=j.remaining;
      fixtureEnergyVsMedian[id]=(energy-clock.median)*100;
    }
    const feature={energy};
    for(const name of ['rhythm','dynamics','harmony','timbre','activityDrop','accent','build','salience','activity']) {
      const trace=profile.traces?.[name];
      const step=profile.samplePeriod||.2;
      const i=Math.min((trace?.length??1)-1,Math.floor(time/step));
      feature[name]=trace?.[i]??0;
    }
    const cue=`${pulse.active ? `PULSE ${pulse.advance>0?"+":"−"}${Math.round(Math.abs(pulse.advance))}°` : "Musical wander"} · ${pulse.completed}/${pulse.count} pulses · ${speed.toFixed(2)}× clock`;
    return {time,scene:cue,explanation:cue,feature,look:{hue:wrap(primary.hue+pulse.offset),targetHue:wrap(primary.target+pulse.offset),
      fixtureHues,fixtureTargets,fixtureProgress,fixtureRemaining,fixtureEnergyVsMedian,independentFixtures:true,
      normalisedMedianLoudness:clock.median,absoluteHue:true,brightness:1,saturation:1,
      colourAcceleration:speed,speedBoost:speed,pulseStrength:pulse.active?1:0,accent:feature.accent,activity:feature.activity,
      musicalState:'MUSICAL_WANDER',cue,clock:elapsed,clockSpeed:speed,clockActivity:activity,clockActivityMedian:clock.activityMedian,clockActivitySource:clock.activitySource,pulse,kinetic,expressive,transitionRange:range}};
  };
}
