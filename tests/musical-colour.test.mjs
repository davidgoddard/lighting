import test from 'node:test';
import assert from 'node:assert/strict';
import {createMusicalClock, createMusicalColourDirector, transitionRange, resolveEnergyScores} from '../musical-colour.mjs';
import {validatePlaybackEvent} from '../playback-integration.js';
const profile=(energy)=>({duration:(energy.length-1)*.2,samplePeriod:.2,traces:{energy,loudness:energy,loudnessVu:energy}});
const flat=profile(Array(501).fill(.5));
const swell=profile(Array.from({length:501},(_,i)=>i>100&&i<150?.95:i>300&&i<350?.05:.5));
test('kinetic score strictly reduces nominal random transition times',()=>{for(const k of [0,25,50,75,100]){const range=transitionRange(k);assert.ok(Math.abs(range.min*1.2-25*(5/25)**(k/100))<1e-9);assert.ok(Math.abs(range.max*1.2-45*(10/45)**(k/100))<1e-9);}assert.ok(transitionRange(20).min>transitionRange(80).min);});
test('flat energy and zero expression leave clock at normal speed',()=>{for(const [p,e] of [[flat,100],[swell,0]]){const c=createMusicalClock(p,e);assert.equal(c.sample(28).speed,1);assert.ok(Math.abs(c.sample(28).clock-28)<1e-9);}});
test('expression stretches and compresses musical time without reversals',()=>{const high=createMusicalClock(swell,100), low=createMusicalClock(swell,20);assert.ok(high.sample(26).speed>low.sample(26).speed);assert.ok(high.sample(65).speed<low.sample(65).speed);let prev=-1;for(let t=0;t<=100;t+=.1){const s=high.sample(t);assert.ok(s.clock>=prev);assert.ok(s.speed>=.12&&s.speed<=3.5);prev=s.clock;}});
test('same seed and position reproduce colours independent of seek order, fixtures wander independently',()=>{const ids=['a','b'];const cfg={seed:'recording',kineticEnergy:80,expressiveEnergy:80};const a=createMusicalColourDirector(swell,cfg,ids), b=createMusicalColourDirector(swell,cfg,ids);const at=a(25);a(99);assert.deepEqual(a(25),at);assert.deepEqual(b(25),at);assert.notEqual(at.look.fixtureHues.a,at.look.fixtureHues.b);assert.ok(at.look.fixtureRemaining.a>=0);});
test('colour transitions stay continuous, even when reaching a new target',()=>{const a=createMusicalColourDirector(swell,{kineticEnergy:100,expressiveEnergy:100},['a']);let prev=a(0).look.fixtureHues.a;for(let t=.02;t<=100;t+=.02){const h=a(t).look.fixtureHues.a;assert.ok(Math.abs(((h-prev+540)%360)-180)<5);prev=h;}});
test('missing scores fall back independently; zero is an actual score; manual mode overrides',()=>{assert.deepEqual(resolveEnergyScores({kineticEnergy:0},{kineticEnergy:40,expressiveEnergy:60}),{kinetic:0,expressive:60,kineticSource:'track',expressiveSource:'manual fallback'});assert.equal(resolveEnergyScores({kineticEnergy:0},{energySource:'manual',kineticEnergy:40}).kinetic,40);});
test('optional playback scores validate without breaking old clients',()=>{const base={schemaVersion:1,event:'playback',sessionId:'x',sequence:0,state:'playing',kind:'tango',path:'/tmp/a.mp3',positionSeconds:0,durationSeconds:100,playbackRate:1,sentAtUnixMs:0};assert.equal(validatePlaybackEvent({...base,kineticEnergy:0,expressiveEnergy:null}).kineticEnergy,0);assert.equal(validatePlaybackEvent(base).kineticEnergy,undefined);assert.throws(()=>validatePlaybackEvent({...base,expressiveEnergy:101}));});

test('pulse detector ignores regular equal pulses and identifies outlier onset', async()=>{
  const {findPulseCandidates,selectUnusualPulses}=await import('../unusual-pulses.mjs');
  const f=Array(401).fill(0); for(let i=10;i<400;i+=10)f[i]=1;
  assert.deepEqual(findPulseCandidates(f,.05,20),[]);
  f[200]=3;
  const p=selectUnusualPulses(findPulseCandidates(f,.05,20),100,2,20);
  assert.equal(p.length,1);assert.equal(p[0].time,10);
});
test('pulse motion arrives at the attack in randomly chosen directions, with persistent signed offsets',async()=>{
  const {createPulseMotion}=await import('../unusual-pulses.mjs');
  const draws=[.1,.9,.9,.1]; let i=0;
  const motion=createPulseMotion([10,20,30,40].map(time=>({time})),120,.35,()=>draws[i++]);
  for(const [t,expected] of [[9.64,0],[9.65,0],[9.825,-60],[10,-120],[10.35,-120],[19.65,-120],[19.825,-60],[20,0],[30,120],[40,0]]){
    assert.ok(Math.abs(motion(t).offset-expected)<1e-8,`${t}: ${motion(t).offset}`);
  }
  assert.equal(motion(9.825).active,true);
  assert.equal(motion(9.825).advance,-120);
  assert.equal(motion(10).active,false);
  assert.equal(motion(10).completed,1);
  assert.equal(motion(10).lastAdvance,-120);
  assert.equal(motion(19.825).advance,120);
  assert.equal(i,4); // no re-rolling when sampling or seeking
  const early=createPulseMotion([{time:.15}],120,.35,()=>.9);
  assert.equal(early(0).offset,0);
  assert.equal(early(.15).offset,120);
});
const hueDelta=(a,b)=>((a-b+540)%360+360)%360-180;
test('ambient accents ease to the shared 45–100 degree destination on the attack, then recover',()=>{
  const withPulse={...flat,pulseCandidates:[{time:10,ratio:3,contrast:8},{time:20,ratio:3,contrast:8}]};
  for(const kineticEnergy of [0,100]){
    const cfg={seed:'pulse-test',kineticEnergy,expressiveEnergy:100,expressiveSensitivity:2};
    const ids=['a','b'];const a=createMusicalColourDirector(withPulse,cfg,ids);
    const first=a(9.1).look.pulse.advance, second=a(19.1).look.pulse.advance;
    for(const angle of [first,second]) assert.ok(Math.abs(angle)>=45 && Math.abs(angle)<=100);
    assert.notEqual(Math.abs(first),Math.abs(second));
    assert.ok(a(9.1).look.cue.includes(`${Math.round(Math.abs(first))}°`));
    for(const [time,angle] of [[10,first],[20,second]]) {
      const start=a(time-1.5).look;
      for(const id of ids)for(const [t,expected] of [[time-1.5,0],[time-.75,angle/2],[time,angle]]){
        const current=a(t).look;
        assert.ok(Math.abs(hueDelta(current.fixtureHues[id],start.fixtureHues[id])-expected)<1e-6,`${t}: ${id}`);
        assert.ok(Math.abs(current.clock-start.clock)<1e-8);
        assert.ok(Math.abs(current.clockSpeed)<1e-8);
      }
      assert.equal(a(time).look.pulse.active,false);
      assert.equal(a(time).look.pulse.holding,false);
      assert.equal(a(time).look.clockRecoveryProgress,0);
      assert.ok(a(time+.1).look.clockSpeed>0);
      assert.ok(a(time+.1).look.clockSpeed<.03);
      assert.ok(Math.abs(a(time+.625).look.clockSpeed-.5)<.001);
      assert.ok(a(time+1.25).look.clockSpeed>.999);
    }
    const at=a(9.1);a(90);assert.deepEqual(a(9.1),at);assert.equal(at.look.pulse.active,true);
    assert.deepEqual(createMusicalColourDirector(withPulse,cfg,ids)(9.1),at);
  }
});

test('palette remains coherent and normal motion is bounded even at maximum settings',()=>{
  const ids=Array.from({length:13},(_,i)=>`fixture-${i}`);
  const a=createMusicalColourDirector(swell,{seed:'ambient',kineticEnergy:100,expressiveEnergy:100,expressiveSensitivity:2},ids);
  let prev=a(0).look;
  for(let t=.02;t<=100;t+=.02){
    const next=a(t).look;
    for(const id of ids){
      assert.ok(Math.abs(hueDelta(next.fixtureHues[id],next.hue))<=42+1e-8);
      assert.ok(Math.abs(hueDelta(next.fixtureHues[id],prev.fixtureHues[id]))<2.02,`fast movement at ${t}`);
    }
    prev=next;
  }
});

test('closely spaced accents are consolidated and all selected pulses have time to settle',()=>{
  const p={...flat,pulseCandidates:[{time:1,ratio:5,contrast:20}, {time:10,ratio:3,contrast:8}, {time:11,ratio:4,contrast:10}, {time:15,ratio:3,contrast:7}, {time:21,ratio:3,contrast:8}]};
  const d=createMusicalColourDirector(p,{pulseSensitivity:2},['a']);
  assert.equal(d(100).look.pulse.count,3);
  assert.equal(d(11).look.pulse.lastTime,11);
  assert.equal(d(21).look.pulse.lastTime,21);
  let previous=d(0).look.fixtureHues.a;
  for(let t=.01;t<=100;t+=.01){
    const hue=d(t).look.fixtureHues.a;
    assert.ok(Math.abs(hueDelta(hue,previous))<1.1,`discontinuity at ${t}`);
    previous=hue;
  }
});

test('activity, not loudness, drives passage speed; sensitivity increases contrast',()=>{
  const activity=Array.from({length:501},(_,i)=>i>100&&i<150?.85:i>300&&i<350?.1:.4);
  const p={...flat,traces:{...flat.traces,activity}};
  const low=createMusicalClock(p,100,0.5), high=createMusicalClock(p,100,2);
  assert.equal(high.activitySource,'activity');
  assert.equal(high.sample(10).speed,1);
  assert.ok(high.sample(25).speed>low.sample(25).speed);
  assert.ok(high.sample(65).speed<low.sample(65).speed);
  assert.equal(high.sample(25).speed,3.5);
  assert.equal(high.sample(65).speed,.12);
  assert.equal(createMusicalClock({...swell,traces:{...swell.traces,activity:Array(501).fill(.3)}},100,2).sample(25).speed,1);
  const quietVariation={...flat,traces:{...flat.traces,activity:Array.from({length:501},(_,i)=>.3+.004*Math.sin(i))}};
  assert.equal(createMusicalClock(quietVariation,100,2).sample(25).speed,1);
});
test('pulse sensitivity is independent of expressive energy and clock sensitivity',()=>{
  const p={...swell,pulseCandidates:[{time:10,ratio:3,contrast:8},{time:20,ratio:1.5,contrast:2.1}]};
  const cfg={seed:'independent',kineticEnergy:30,expressiveEnergy:100,expressiveSensitivity:2,pulseSensitivity:2};
  const high=createMusicalColourDirector(p,cfg,['a']);
  const none=createMusicalColourDirector(p,{...cfg,pulseSensitivity:0},['a']);
  const steady=createMusicalColourDirector(p,{...cfg,expressiveEnergy:0,expressiveSensitivity:0},['a']);
  const lowPulse=createMusicalColourDirector(p,{...cfg,pulseSensitivity:.5},['a']);
  assert.equal(high(10).look.pulse.count,2);
  assert.equal(steady(10).look.pulse.count,2);
  assert.equal(lowPulse(10).look.pulse.count,1);
  assert.equal(none(10).look.pulse.count,0);
  assert.equal(high(25).look.clockSpeed,none(25).look.clockSpeed);
  assert.ok(high(25).look.clock<none(25).look.clock); // pauses are intentional
  assert.equal(steady(25).look.clockSpeed,1);
  for(const t of [9.65,9.825,10,19.65,19.825,20,21]){
    assert.deepEqual(high(t).look.pulse,steady(t).look.pulse);
    assert.equal(none(t).look.pulse.offset,0);
  }
});


test('random magnitude and direction are selected independently per pulse, and motion arrives on time',async()=>{
  const {createPulseMotion}=await import('../unusual-pulses.mjs');
  const draws=[.1,0,.9,.5,.9,.999,.1,.25]; let i=0;
  const motion=createPulseMotion([10,20,30,40].map(time=>({time})),[90,180],.35,()=>draws[i++]);
  let sum=0;
  for(const [t,angle] of [[10,-90],[20,135],[30,179.91],[40,-112.5]]){
    assert.ok(Math.abs(motion(t-.35).offset-sum)<1e-8);
    assert.ok(Math.abs(motion(t-.175).offset-sum-angle/2)<1e-8);
    sum+=angle;
    assert.ok(Math.abs(motion(t).offset-sum)<1e-8);
    assert.ok(Math.abs(motion(t).lastAdvance-angle)<1e-8);
  }
  assert.equal(i,8);
  assert.equal(motion(10).lastAdvance,-90);
  assert.equal(i,8);
});

 test('palette variations are seeded independently per fixture and legacy assignments have no effect',()=>{
  const cfg={seed:'start-colour',kineticEnergy:50,expressiveEnergy:80};
  const ids=['a','b'];
  const a=createMusicalColourDirector(swell,cfg,ids);
  const b=createMusicalColourDirector(swell,cfg,ids,{a:{baseHue:120,direction:'clockwise',band:'vu',mode:'audio'}});
  assert.notEqual(a(0).look.fixtureHues.a,a(0).look.fixtureHues.b);
  for(const t of [0,1,15,30,75,100]) assert.deepEqual(a(t),b(t));
});


test('a crescendo with rhythmic support adds momentum without requiring an exceptional pulse',()=>{
  const activity=Array.from({length:501},(_,i)=>i>=100&&i<150?.55:.5);
  const energy=Array.from({length:501},(_,i)=>i>=100&&i<150?Math.min(.85,.3+(i-100)*.02):.3);
  const build=Array.from({length:501},(_,i)=>i>=100&&i<150?.9:0);
  const p={...flat,traces:{...flat.traces,activity,energy,build}};
  const without={...p,traces:{...p.traces,build:Array(501).fill(0)}};
  const a=createMusicalClock(p,75,1),b=createMusicalClock(without,75,1);
  assert.ok(a.sample(23).speed>b.sample(23).speed*1.2);
  assert.equal(createMusicalClock(p,75,0).sample(23).speed,1);
  assert.equal(a.sample(60).speed,1);
  const sustained={...p,traces:{...p.traces,activity:Array(501).fill(.5),energy:Array(501).fill(.8)}};
  assert.equal(createMusicalClock(sustained,100,2).sample(23).speed,1);
});
test('dramatic accents leave perceptible time for independent phrase motion between events',()=>{
  const p={...swell,pulseCandidates:[10,13.3,16.6].map(time=>({time,ratio:3,contrast:8}))};
  const d=createMusicalColourDirector(p,{seed:'dramatic',kineticEnergy:80,expressiveEnergy:80,expressiveSensitivity:1,pulseSensitivity:2},['a']);
  assert.equal(d(20).look.pulse.count,3);
  assert.equal(d(10).look.clockSpeed,0);
  assert.ok(d(10.3).look.clockSpeed>0);
  assert.ok(d(10.5).look.clockSpeed>d(10.3).look.clockSpeed);
  assert.ok(d(11.1).look.clockSpeed>.9);
  assert.ok(d(11.5).look.clock>d(10.7).look.clock+.6);
  assert.ok(Math.abs(hueDelta(d(11.5).look.fixtureHues.a,d(10.7).look.fixtureHues.a))>1);
});


test('sinusoidal release restores the local rate quickly in vigorous music and slowly in lyrical music',()=>{
  const p={...swell,pulseCandidates:[25,65].map(time=>({time,ratio:3,contrast:8}))};
  const cfg={seed:'adaptive-release',kineticEnergy:80,expressiveEnergy:100,expressiveSensitivity:2,pulseSensitivity:2};
  const d=createMusicalColourDirector(p,cfg,['a','b']);
  const normal=createMusicalClock(p,100,2);
  for(const [attack,length] of [[25,.55],[65,3]]){
    const target=normal.sample(attack).speed;
    const at=d(attack).look;
    assert.equal(at.clockSpeed,0);
    assert.equal(at.clockTargetSpeed,target);
    assert.equal(at.clockRecoveryProgress,0);
    assert.ok(Math.abs(d(attack+length/2).look.clockSpeed/target-.5)<.004);
    assert.ok(Math.abs(d(attack+length).look.clockSpeed-target)<1e-9);
    let previous=0;
    for(let t=.025;t<length;t+=.025){
      const speed=d(attack+t).look.clockSpeed;
      assert.ok(speed>=previous-1e-9 && speed<=target+1e-9);
      previous=speed;
    }
  }
  assert.ok(d(25+.25).look.clockSpeed>1);
  assert.ok(d(65+.25).look.clockSpeed<.01);
  const at=d(25.3);d(90);assert.deepEqual(d(25.3),at);
});

test('recovery tracks a changing musical speed and is interrupted smoothly by a new accent',()=>{
  const activity=Array.from({length:501},(_,i)=>i>=51&&i<90?.9:i>=300&&i<350?.1:.5);
  const p={...flat,traces:{...flat.traces,activity},pulseCandidates:[10,13.3,65,68.3].map(time=>({time,ratio:3,contrast:8}))};
  const cfg={kineticEnergy:100,expressiveEnergy:100,expressiveSensitivity:2,pulseSensitivity:2};
  const d=createMusicalColourDirector(p,cfg,['a']);
  assert.equal(d(10).look.clockSpeed,0);
  assert.ok(d(10.7).look.clockTargetSpeed>d(10).look.clockTargetSpeed);
  assert.ok(d(10.9).look.clockSpeed>3);
  // The next approach starts before the quiet release has completed.
  assert.ok(d(66).look.clockRecoveryProgress<1);
  assert.equal(d(66.8).look.clockSpeed,0);
  assert.equal(d(68.3).look.clockSpeed,0);
  assert.equal(d(68.3).look.clockRecoveryProgress,0);
  let prev=d(64).look;
  for(let t=64.01;t<70;t+=.01){
    const next=d(t).look;
    assert.ok(next.clock>=prev.clock-1e-9);
    assert.ok(Math.abs(hueDelta(next.fixtureHues.a,prev.fixtureHues.a))<1.1);
    prev=next;
  }
});

test('repeating salient attacks reinforce momentum; a stronger outlier still punctuates',async()=>{
  const {classifyPulsePatterns}=await import('../unusual-pulses.mjs');
  const recurring=[10,14.85,19.7,24.55,29.4,34.25].map(time=>({time,ratio:3,contrast:6}));
  recurring[3]={...recurring[3],ratio:6,contrast:14};
  const classified=classifyPulsePatterns(recurring);
  assert.deepEqual(classified.accents.map(p=>p.time),[24.55]);
  assert.equal(classified.recurring.length,5);
  const p={...flat,pulseCandidates:recurring};
  const cfg={seed:'rhythmic',kineticEnergy:80,expressiveEnergy:0,expressiveSensitivity:0,pulseSensitivity:2};
  const d=createMusicalColourDirector(p,cfg,['a']);
  assert.equal(d(10).look.pulse.count,1);
  assert.equal(d(10).look.recurringPulseCount,5);
  assert.ok(d(10).look.clockSpeed>1.5);
  assert.equal(d(11.2).look.clockSpeed,1);
  assert.equal(d(24.55).look.clockSpeed,0);
  assert.equal(d(24.55).look.clockRecoveryProgress,0);
  assert.ok(d(24.8).look.clockSpeed>0);
  const none=createMusicalColourDirector(p,{...cfg,pulseSensitivity:0},['a']);
  assert.equal(none(10).look.recurringPulseCount,0);
  assert.equal(none(10).look.clockSpeed,1);
  const at=d(14.85);d(80);assert.deepEqual(d(14.85),at);
});

test('ordinary palette motion has a steady angular rate except at brief direction reversals',()=>{
  const d=createMusicalColourDirector(flat,{seed:'velocity',kineticEnergy:80,expressiveEnergy:0,pulseSensitivity:0},['a']);
  let previous=d(0).look.hue;
  const expected=60/((transitionRange(80).min+transitionRange(80).max)/2);
  let steady=0, samples=0;
  for(let t=.02;t<99;t+=.02){
    const hue=d(t).look.hue, v=Math.abs(hueDelta(hue,previous))/.02;
    assert.ok(v<=expected+1e-6);
    if(Math.abs(v-expected)<1e-6) steady++;
    samples++;previous=hue;
  }
  assert.ok(steady/samples>.9,`${steady/samples} steady samples`);
});

test('sustained activity changes shape the phrase even without detected build events',()=>{
  const activity=Array.from({length:501},(_,i)=>i<100?.3:i<200?.3+(i-100)*.003:i<300?.6:i<400?.6-(i-300)*.003:.3);
  const p={...flat,traces:{...flat.traces,activity,build:Array(501).fill(0)}};
  const d=createMusicalClock(p,80,1);
  assert.ok(d.sample(38).speed>d.sample(28).speed);
  assert.ok(d.sample(50).speed>d.sample(12).speed*2);
  assert.ok(d.sample(78).speed<d.sample(62).speed);
  assert.equal(createMusicalClock(p,0,2).sample(50).speed,1);
});
