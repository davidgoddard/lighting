import { selectUnusualPulses, classifyPulsePatterns, createPulseMotion } from "./unusual-pulses.mjs";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = x => x*x*(3-2*x);
// Speed up ordinary palette journeys without changing the musical clock
// or its accent arrival and recovery envelope.
const ORDINARY_SPEED = 1.2;
const ACCENT = Object.freeze({ angle: [45,100], approach: 1.5, spacing: 3.2, brake: .25, recoveryMin: .55, recoveryNominal: 1.25, recoveryMax: 3, recoveryStep: .025 });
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
  return { min: 25 * (5/25)**k / ORDINARY_SPEED, max: 45 * (10/45)**k / ORDINARY_SPEED };
}
// Use onset activity (not loudness) to shape phrase-level motion. The
// analyser has already smoothed activity, so no long second smoothing pass.
// The contrast is measured relative to this recording, with a minimum span
// and a deadband to avoid amplifying tiny fluctuations in steady passages.
export function createMusicalClock(profile, expressive, sensitivity = 1, recurring = [], pulseSensitivity = 2) {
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
  const builds = profile.traces?.build?.length ? read(profile.traces.build) : null;
  const lookback = Math.max(1, Math.round(5 / step));
  // A longer contour distinguishes an energetic phrase from an isolated onset.
  // The existing activity trace remains the primary, faster component.
  const radius=Math.max(1,Math.round(2/step));
  const prefix=new Float64Array(count+1);
  for(let i=0;i<count;i++) prefix[i+1]=prefix[i]+values[i];
  const phraseAt=i=>{const a=Math.max(0,i-radius),b=Math.min(count,i+radius+1);return (prefix[b]-prefix[a])/(b-a);};
  const contrastOf=delta=>Math.sign(delta)*clamp((Math.abs(delta)-.015)/((delta<0?lower:upper)-.015),0,1);
  const times = new Float64Array(count), rates = new Float64Array(count);
  const phraseRates=new Float64Array(count);
  const pushGain=.65*clamp(pulseSensitivity,0,2)/2;
  const pushRadius=.9;
  let pulseIndex=0;
  for(let i=0;i<count;i++) {
    const delta = values[i]-activityMedian;
    const contrast = contrastOf(delta);
    const phraseContrast=contrastOf(phraseAt(i)-activityMedian);
    // A sustained build can add momentum before the lively passage arrives.
    // Require a meaningful energy rise and either rising or reasonably active
    // onsets, rather than treating every loud sustained note as a crescendo.
    const past = Math.max(0, i-lookback);
    const rise = clamp((energy[i]-energy[past]-.05)/.20,0,1);
    const rhythmicSupport = Math.max(
      clamp((values[i]-values[past]-.015)/.08,0,1),
      clamp((delta+.04)/.08,0,1));
    const build = builds ? clamp((builds[i]-.3)/.5,0,1)*rise*rhythmicSupport : 0;
    // Sustained propulsion gets more weight than a fleeting spike. A rising
    // or falling activity contour shapes the phrase without relying on a
    // peak-event detector (a smooth crescendo may have no sharp peak).
    const activityRise=clamp((phraseAt(i)-phraseAt(past))/.12,-1,1);
    const agreement=Math.sign(contrast)===Math.sign(phraseContrast) ? phraseContrast : 0;
    const trend=Math.abs(contrast)>.05 && Math.sign(activityRise)===Math.sign(contrast) ? activityRise : 0;
    const motion = clamp(contrast + .30*agreement + .18*trend + .8*build,-1.3,1.3);
    // Stronger phrase-level contrast without a high-speed rainbow sweep.
    // Zero expression or sensitivity still means exactly 1×.
    phraseRates[i] = clamp(Math.exp(gain*motion*(motion<0?Math.log(3):Math.log(3.5))),.12,3.5);
    // Recurring strong beats reinforce momentum: a modest raised-cosine
    // push, peaking on the beat, rather than a separate hue jump and stop.
    // No gain on a stopped clock and no additional brightness modulation.
    const t=i*step;
    while(pulseIndex<recurring.length && recurring[pulseIndex].time<t-pushRadius) pulseIndex++;
    let push=0;
    for(let j=pulseIndex;j<recurring.length && recurring[j].time<=t+pushRadius;j++) {
      const phase=Math.abs(t-recurring[j].time)/pushRadius;
      push=Math.max(push,pushGain*(1+Math.cos(Math.PI*phase))/2);
    }
    rates[i]=Math.min(4,phraseRates[i]*(1+push));
    if(i) times[i]=times[i-1]+step*(rates[i-1]+rates[i])/2;
  }
  return { duration, median, activityMedian, activitySource, total: sample(duration).clock, sample };
  function sample(position) {
    const time = clamp(Number(position)||0,0,duration);
    const x = Math.min(count-1,time/step), i=Math.floor(x), j=Math.min(count-1,i+1), f=x-i;
    return {time, clock: times[i] + step*(rates[i]*f + (rates[j]-rates[i])*f*f/2),
      speed: rates[i]+(rates[j]-rates[i])*f, phraseSpeed:phraseRates[i]+(phraseRates[j]-phraseRates[i])*f, energy: energy[i]+(energy[j]-energy[i])*f,
      activity: values[i]+(values[j]-values[i])*f};
  }
}
// Stop the ordinary journey during the accent approach. At arrival, its
// velocity is zero, not a fixed dwell: a half-cosine envelope restores the
// live, activity-driven speed. Recovery progress itself advances on musical
// time, bounded in real seconds so a sparse passage releases gradually and
// an energetic passage releases promptly. The next approach can interrupt a
// recovery smoothly. Preintegrate the timeline for deterministic seeking.
function punctuateClock(base, events, step) {
  if (!events.length) return base;
  const {brake, recoveryMin, recoveryNominal, recoveryMax, recoveryStep}=ACCENT;
  const duration=base.duration;
  const recoveryRate=speed=>clamp(speed/recoveryNominal,1/recoveryMax,1/recoveryMin);
  const knots=new Set([0,duration]);
  for(let i=1;i*step<duration;i++) knots.add(i*step);
  for(const e of events) {
    for(const t of [e.start-brake,e.start,e.time]) knots.add(clamp(t,0,duration));
    // Dense sampling only near accents. Include the exact attack and brake
    // endpoints, independent of the analysis frame grid.
    for(let i=1;i*recoveryStep<brake;i++) knots.add(clamp(e.start-brake+i*recoveryStep,0,duration));
    for(let i=1;i*recoveryStep<=recoveryMax+recoveryStep/2;i++) knots.add(clamp(e.time+i*recoveryStep,0,duration));
  }
  const positions=[...knots].sort((a,b)=>a-b);
  const rates=new Float64Array(positions.length), times=new Float64Array(positions.length), releases=new Float64Array(positions.length);
  let nextIndex=0, release=1, previousBaseSpeed=base.sample(0).speed;
  for(let i=0;i<positions.length;i++) {
    const t=positions[i], baseSpeed=base.sample(t).speed;
    if(i && release<1) release=Math.min(1,release+(t-positions[i-1])*(recoveryRate(previousBaseSpeed)+recoveryRate(baseSpeed))/2);
    if(release>1-1e-12) release=1;
    while(nextIndex<events.length && t>=events[nextIndex].time) {
      nextIndex++; release=0;
    }
    // Half-cosine ramp: zero acceleration at both ends of the recovery.
    let gate=(1-Math.cos(Math.PI*release))/2;
    const next=events[nextIndex];
    if(next && t>=next.start-brake) {
      gate*=t<next.start ? 1-smoothstep(clamp((t-next.start+brake)/brake,0,1)) : 0;
    }
    releases[i]=release;
    rates[i]=baseSpeed*gate;
    if(i) times[i]=times[i-1]+(t-positions[i-1])*(rates[i-1]+rates[i])/2;
    previousBaseSpeed=baseSpeed;
  }
  return {...base,total:times.at(-1),sample(position) {
    const original=base.sample(position),t=original.time;
    let lo=0,hi=positions.length-1;
    while(lo<hi) {const mid=Math.ceil((lo+hi)/2);if(positions[mid]<=t)lo=mid;else hi=mid-1;}
    const j=Math.min(lo+1,positions.length-1), width=positions[j]-positions[lo];
    const f=width?(t-positions[lo])/width:0;
    return {...original,clock:times[lo]+width*(rates[lo]*f+(rates[j]-rates[lo])*f*f/2),
      speed:rates[lo]+(rates[j]-rates[lo])*f, targetSpeed:original.speed,
      recoveryProgress:releases[lo]+(releases[j]-releases[lo])*f};
  }};
}

// A shared palette moves at an energy-defined angular rate. Random targets
// choose direction and distance, not arbitrary velocity envelopes. Each
// fixture has a small independently seeded variation around that palette.
function makeJourney(seed, range, maxClock, local=false) {
  const random = seededRandom(seed), initial=seededRandom(`${seed}:initial-hue`);
  const home=local ? -32+64*initial() : 360*initial();
  const velocity=Math.min((local?4:12)*ORDINARY_SPEED,(local?10:60)/((local?2:1)*(range.min+range.max)/2));
  const segments=[];
  let start=0, from=local ? home-10+20*initial() : home;
  const nextDistance=()=>local ? home-10+20*random()-from : (random()<.5 ? -1 : 1)*(35+50*random());
  let distance=nextDistance(), previousDirection=0;
  do {
    const direction=Math.sign(distance);
    const target=from+distance;
    const next=local ? home-10+20*random()-target : (random()<.5?-1:1)*(35+50*random());
    const travel=Math.abs(distance)/velocity;
    // Retain constant angular velocity across same-direction targets. Only
    // actual reversals require a brief smooth braking/acceleration window.
    // The half-cosine ramps integrate to half their duration at full speed.
    const rampIn=previousDirection && previousDirection!==direction ? Math.min(.4,travel*.25) : 0;
    const rampOut=Math.sign(next)!==direction ? Math.min(.4,travel*.25) : 0;
    const seconds=Math.max(1e-6,travel+(rampIn+rampOut)/2);
    segments.push({start,end:start+seconds,from,distance,seconds,direction,rampIn,rampOut});
    from=local?target:wrap(target); start+=seconds;
    previousDirection=direction; distance=next;
  } while(start<=maxClock);
  const rampIntegral=(t,length)=>.5*(t-length/Math.PI*Math.sin(Math.PI*t/length));
  return clock=>{
    let low=0,high=segments.length-1;
    while(low<high){const mid=(low+high)>>1;if(clock>=segments[mid].end)low=mid+1;else high=mid;}
    const seg=segments[low],t=clamp(clock-seg.start,0,seg.seconds);
    const {rampIn,rampOut,seconds}=seg;
    let motion=t-rampIn/2;
    if(rampIn && t<rampIn) motion=rampIntegral(t,rampIn);
    else if(rampOut && t>seconds-rampOut) motion=seconds-(rampIn+rampOut)/2-rampIntegral(seconds-t,rampOut);
    const hue=seg.from+seg.direction*Math.min(Math.abs(seg.distance),Math.max(0,motion*velocity));
    return {hue:local?hue:wrap(hue),target:local?seg.from+seg.distance:wrap(seg.from+seg.distance),progress:t/seconds,remaining:Math.max(0,seg.end-clock)};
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
  const range=transitionRange(kinetic);
  // Keep the approach distinct. Recovery may be interrupted by the next accent.
  const selected=selectUnusualPulses((profile.pulseCandidates??[]).filter(p=>p.time>=ACCENT.approach), 100, config.pulseSensitivity ?? 2, profile.duration, ACCENT.spacing);
  const {accents:pulses,recurring}=classifyPulsePatterns(selected);
  const baseClock=createMusicalClock(profile,expressive,config.expressiveSensitivity ?? 1,recurring,config.pulseSensitivity ?? 2);
  const seed=config.seed ?? 'musical-wander';
  const pulseMotion=createPulseMotion(pulses,ACCENT.angle,ACCENT.approach,seededRandom(`${seed}:pulse-directions`),0);
  const step=Number.isFinite(profile.samplePeriod)&&profile.samplePeriod>0?Math.min(.2,profile.samplePeriod):.2;
  const clock=punctuateClock(baseClock,pulseMotion.events,step);
  const master=makeJourney(`${seed}:master`,range,clock.total);
  const journeys=Object.fromEntries(fixtureIds.map(id=>[id,makeJourney(`${seed}:${id}`,range,clock.total,true)]));
  return position=>{
    const {time,clock:elapsed,speed,energy,activity,phraseSpeed,targetSpeed=speed,recoveryProgress=1}=clock.sample(position);
    const pulse=pulseMotion(time);
    const primary=master(elapsed);
    const paletteTarget=pulse.active ? primary.hue+pulse.offset+pulse.advance*(1-smoothstep(pulse.progress)) : primary.target+pulse.offset;
    const fixtureHues={}, fixtureTargets={}, fixtureProgress={}, fixtureRemaining={}, fixtureEnergyVsMedian={};
    for(const id of fixtureIds) {
      const j=journeys[id](elapsed);
      fixtureHues[id]=wrap(primary.hue+j.hue+pulse.offset);
      fixtureTargets[id]=wrap(paletteTarget+j.hue);
      fixtureProgress[id]=pulse.active ? pulse.progress : primary.progress;
      fixtureRemaining[id]=pulse.active ? Math.max(0,pulse.nextTime-time) : primary.remaining;
      fixtureEnergyVsMedian[id]=(energy-clock.median)*100;
    }
    const feature={energy};
    for(const name of ['rhythm','dynamics','harmony','timbre','activityDrop','accent','build','salience','activity']) {
      const trace=profile.traces?.[name];
      const step=profile.samplePeriod||.2;
      const i=Math.min((trace?.length??1)-1,Math.floor(time/step));
      feature[name]=trace?.[i]??0;
    }
    const cue=`${pulse.active ? `PULSE ${pulse.advance>0?"+":"−"}${Math.round(Math.abs(pulse.advance))}°` : pulse.lastTime!==null && recoveryProgress<1 ? `Accent recovery ${Math.round(recoveryProgress*100)}%` : phraseSpeed && targetSpeed>phraseSpeed*1.08 ? "Rhythmic momentum" : "Musical wander"} · ${pulse.completed}/${pulse.count} accents · ${recurring.length} rhythmic pushes · ${speed.toFixed(2)}× clock${!pulse.active && recoveryProgress<1 ? ` → ${targetSpeed.toFixed(2)}×` : ""}`;
    return {time,scene:cue,explanation:cue,feature,look:{hue:wrap(primary.hue+pulse.offset),targetHue:wrap(paletteTarget),
      fixtureHues,fixtureTargets,fixtureProgress,fixtureRemaining,fixtureEnergyVsMedian,independentFixtures:true,
      normalisedMedianLoudness:clock.median,absoluteHue:true,brightness:1,saturation:1,
      colourAcceleration:speed,speedBoost:speed,pulseStrength:pulse.active?1:0,accent:feature.accent,activity:feature.activity,
      musicalState:'MUSICAL_WANDER',cue,clock:elapsed,clockSpeed:speed,clockTargetSpeed:targetSpeed,clockRecoveryProgress:recoveryProgress,clockActivity:activity,clockActivityMedian:clock.activityMedian,clockActivitySource:clock.activitySource,recurringPulseCount:recurring.length,selectedPulseCount:selected.length,pulse,kinetic,expressive,transitionRange:range}};
  };
}
