// Compare each onset peak with neighbouring actual onset peaks, not with a
// smoothed loudness envelope or a track-normalised accent trace.
const median = values => {
  const a = [...values].sort((x,y)=>x-y);
  return a.length ? (a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2 : 0;
};
export function findPulseCandidates(flux, step, duration, timeOffset = 0) {
  if (!(step > 0) || flux.length < 3) return [];
  const peaks=[];
  // Suppress double detections of the same attack.
  for (let i=1;i<flux.length-1;i++) {
    const value=flux[i];
    if (!(value>0 && value>=flux[i-1] && value>flux[i+1])) continue;
    const time=i*step+timeOffset;
    if(time<.15 || time>duration-.35) continue;
    const previous=peaks.at(-1);
    if(previous && time-previous.time<.12) {
      if(value>previous.value) peaks[peaks.length-1]={time,value};
    } else peaks.push({time,value});
  }
  const typical=median(peaks.map(p=>p.value));
  const audible=peaks.filter(p=>p.value>=Math.max(1e-9,typical*.3));
  const candidates=[];
  for(let i=0;i<audible.length;i++) {
    const p=audible[i], neighbours=[];
    for(let j=i-1;j>=0 && p.time-audible[j].time<=4;j--) neighbours.push(audible[j].value);
    for(let j=i+1;j<audible.length && audible[j].time-p.time<=4;j++) neighbours.push(audible[j].value);
    if(neighbours.length<4) continue;
    const reference=median(neighbours);
    const deviation=median(neighbours.map(v=>Math.abs(v-reference)));
    const ratio=p.value/Math.max(reference,1e-9);
    const contrast=(p.value-reference)/Math.max(deviation, reference*.15,1e-9);
    if(ratio>=1.25 && contrast>=1.5 && p.value>=typical*.8) candidates.push({time:p.time,ratio,contrast});
  }
  return candidates;
}
export function selectUnusualPulses(candidates, expressive, sensitivity=1, duration=Infinity, minimumSpacing=.85) {
  const gain=Math.max(0,Math.min(2,expressive/100*sensitivity));
  if(!gain) return [];
  const minRatio=2.2-.4*gain, minContrast=4-1*gain;
  const eligible=(candidates??[]).filter(p=>Number.isFinite(p.time)&&p.time>0&&p.time<=duration&&p.ratio>=minRatio&&p.contrast>=minContrast);
  const selected=[];
  for(const p of [...eligible].sort((a,b)=>b.contrast-a.contrast||a.time-b.time)) {
    if(selected.every(q=>Math.abs(p.time-q.time)>=minimumSpacing)) selected.push(p);
  }
  return selected.sort((a,b)=>a.time-b.time);
}
// Detect repeating accents after the existing salience and spacing selection.
// Require at least four equally spaced events, not merely two nearby accents.
// Retain an exceptional outlier even when it lands on the repeating pattern.
export function classifyPulsePatterns(pulses) {
  const ordered=[...pulses].sort((a,b)=>a.time-b.time);
  const recurring=new Set();
  for(let i=0;i+3<ordered.length;i++) {
    const period=ordered[i+1].time-ordered[i].time;
    if(period<1.5 || period>10) continue;
    const tolerance=Math.max(.12,period*.035);
    let end=i+1;
    while(end+1<ordered.length && Math.abs(ordered[end+1].time-ordered[end].time-period)<=tolerance) end++;
    if(end-i<3) continue;
    const run=ordered.slice(i,end+1);
    const typicalContrast=median(run.map(p=>p.contrast));
    const typicalRatio=median(run.map(p=>p.ratio));
    for(const p of run) {
      // A much stronger attack is punctuation, even on a regular downbeat.
      if(p.contrast>=1.65*typicalContrast && p.ratio>=1.35*typicalRatio) continue;
      recurring.add(p);
    }
    i=end-1;
  }
  return {accents:ordered.filter(p=>!recurring.has(p)), recurring:ordered.filter(p=>recurring.has(p))};
}

// Choose one direction and (when given a range) magnitude per pulse, shared
// by all fixtures. Precompute signed offsets so seeking and frame-rate changes
// never re-roll the choices. A numeric angle still supports fixed motion.
// The motion eases to rest on the detected attack and holds the new colour.
export function createPulseMotion(pulses, degrees=[45,100], seconds=1.8, random=Math.random, holdSeconds=1.5) {
  let total=0;
  const events=pulses.map(p=>{
    const direction=random()<.5?-1:1;
    const magnitude=Array.isArray(degrees)
      ? degrees[0]+(degrees[1]-degrees[0])*random()
      : degrees;
    const advance=direction*magnitude;
    const before=total;
    total+=advance;
    return {...p,start:Math.max(0,p.time-seconds),holdUntil:p.time+holdSeconds,advance,before,after:total};
  });
  const sample = time=>{
    let low=0, high=events.length;
    while(low<high) {
      const mid=(low+high)>>1;
      if(events[mid].time<=time) low=mid+1; else high=mid;
    }
    const n=low, next=events[n], last=events[n-1];
    const active=Boolean(next && time>=next.start);
    const progress=active?Math.max(0,Math.min(1,(time-next.start)/(next.time-next.start))):0;
    const eased=progress*progress*(3-2*progress);
    return {offset:active?next.before+next.advance*eased:(last?.after??0),
      holding:Boolean(last && time<last.holdUntil), holdUntil:last?.holdUntil??null,
      active, completed:n, lastTime:last?.time??null, nextTime:next?.time??null,
      count:events.length, advance:active?next.advance:0, nextAdvance:next?.advance??null,
      lastAdvance:last?.advance??null, startTime:active?next.start:null, progress};
  };
  return Object.assign(sample, {events});
}
