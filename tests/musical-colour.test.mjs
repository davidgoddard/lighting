import test from 'node:test';
import assert from 'node:assert/strict';
import {createMusicalClock, createMusicalColourDirector, transitionRange, resolveEnergyScores} from '../musical-colour.mjs';
import {validatePlaybackEvent} from '../playback-integration.js';
const profile=(energy)=>({duration:(energy.length-1)*.2,samplePeriod:.2,traces:{energy,loudness:energy,loudnessVu:energy}});
const flat=profile(Array(501).fill(.5));
const swell=profile(Array.from({length:501},(_,i)=>i>100&&i<150?.95:i>300&&i<350?.05:.5));
test('kinetic score strictly reduces nominal random transition times',()=>{assert.deepEqual(transitionRange(0),{min:35,max:60});assert.ok(Math.abs(transitionRange(100).min-3)<1e-9);assert.ok(Math.abs(transitionRange(100).max-8)<1e-9);assert.ok(transitionRange(20).min>transitionRange(80).min);});
test('flat energy and zero expression leave clock at normal speed',()=>{for(const [p,e] of [[flat,100],[swell,0]]){const c=createMusicalClock(p,e);assert.equal(c.sample(28).speed,1);assert.ok(Math.abs(c.sample(28).clock-28)<1e-9);}});
test('expression stretches and compresses musical time without reversals',()=>{const high=createMusicalClock(swell,100), low=createMusicalClock(swell,20);assert.ok(high.sample(26).speed>low.sample(26).speed);assert.ok(high.sample(65).speed<low.sample(65).speed);let prev=-1;for(let t=0;t<=100;t+=.1){const s=high.sample(t);assert.ok(s.clock>=prev);assert.ok(s.speed>=.2&&s.speed<=4);prev=s.clock;}});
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
test('every audio fixture completes the same signed random 90–180-degree offset on the pulse independently of kinetic speed and seeking',()=>{
  const withPulse={...flat,pulseCandidates:[{time:10,ratio:3,contrast:8},{time:20,ratio:3,contrast:8}]};
  for(const kineticEnergy of [0,100]){
    const cfg={seed:'pulse-test',kineticEnergy,expressiveEnergy:100,expressiveSensitivity:2};
    const ids=['a','b'];const a=createMusicalColourDirector(withPulse,cfg,ids), b=createMusicalColourDirector(flat,cfg,ids);
    const first=a(9.825).look.pulse.advance, second=a(19.825).look.pulse.advance;
    for(const angle of [first,second]) assert.ok(Math.abs(angle)>=90 && Math.abs(angle)<=180);
    assert.notEqual(Math.abs(first),Math.abs(second));
    assert.ok(a(9.825).look.cue.includes(`${Math.round(Math.abs(first))}°`));
    for(const id of ids)for(const [t,expected] of [[9.64,0],[9.65,0],[9.825,first/2],[10,first],[10.35,first],[19.65,first],[19.825,first+second/2],[20,first+second],[20.35,first+second]]){
      const delta=((a(t).look.fixtureHues[id]-b(t).look.fixtureHues[id]-expected+540)%360+360)%360-180;
      assert.ok(Math.abs(delta)<1e-6,`${t}: ${delta}`);
    }
    const at=a(9.825);a(90);assert.deepEqual(a(9.825),at);assert.equal(at.look.pulse.active,true);
    assert.deepEqual(createMusicalColourDirector(withPulse,cfg,ids)(9.825),at);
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
  assert.equal(high.sample(25).speed,6);
  assert.equal(high.sample(65).speed,.05);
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
  assert.equal(high(25).look.clock,none(25).look.clock);
  assert.equal(steady(25).look.clockSpeed,1);
  for(const t of [9.65,9.825,10,19.65,19.825,20,21]){
    assert.deepEqual(high(t).look.pulse,steady(t).look.pulse);
    const a=high(t).look,b=none(t).look;
    assert.ok(Math.abs(((a.fixtureHues.a-b.fixtureHues.a-a.pulse.offset+540)%360+360)%360-180)<1e-6);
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

 test('initial hue is seeded independently per fixture and legacy assignments have no effect',()=>{
  const cfg={seed:'start-colour',kineticEnergy:50,expressiveEnergy:80};
  const ids=['a','b'];
  const a=createMusicalColourDirector(swell,cfg,ids);
  const b=createMusicalColourDirector(swell,cfg,ids,{a:{baseHue:120,direction:'clockwise',band:'vu',mode:'audio'}});
  assert.notEqual(a(0).look.fixtureHues.a,a(0).look.fixtureHues.b);
  for(const t of [0,1,15,30,75,100]) assert.deepEqual(a(t),b(t));
});
