import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { createEngineEnergy } from '../engine-energy.mjs';
import { resolveEnergyScores } from '../musical-colour.mjs';
import { scoreTandaEnergy } from '../tanda-energy-scoring.mjs';
const calibration = JSON.parse(readFileSync(new URL('../tanda-energy-calibration.json',import.meta.url)));
const power = Array(133).fill(0);
for (const dimension of Object.values(calibration.dimensions)) for (const f of dimension.features) {
  if (f.transform === 'p90-minus-p10') { power[f.p90Index]=f.centre; power[f.p10Index]=0; } else power[f.index]=f.centre;
}
const a=calibration.algorithm;
const response={schema:a.diagnosticSchemaVersion, engineVersion:a.engineVersion, modelVersion:a.modelVersion, policy:a.enginePolicy, candidate:a.engineCandidate, reportedBpm:90, diagnostics:{power, observable:true, acousticOK:true}};
const fileStat=async()=>({isFile:()=>true,size:100,mtimeMs:1,ctimeMs:1});
const event={sessionId:'one',kind:'tango',state:'playing',path:'/audio/example.mp3'};
const config={energySource:'track',kineticEnergy:20,expressiveEnergy:30};
const expected=scoreTandaEnergy(response,calibration);
async function settle(engine,event,config) { for(let i=0;i<100;i++){const s=engine.view(event,config);if(s.status!=='analysing')return s;await wait(2);}throw Error('analysis did not settle'); }
test('local engine runs once per active recording and caches a replay',async()=>{
  let calls=0;
  const engine=createEngineEnergy({executable:'/trusted/engine',fileStat,run:async(exe,args)=>{calls++;assert.equal(exe,'/trusted/engine');assert.deepEqual(args,[event.path,'--policy','cap-5','--candidate','math-fusion','--ffmpeg','ffmpeg','--diagnostics']);return {stdout:JSON.stringify(response)};}});
  engine.observe(event,config);engine.observe(event,config);
  assert.deepEqual((await settle(engine,event,config)).scores,expected);
  assert.equal(calls,1);
  const next={...event,sessionId:'two'};engine.observe(next,config);
  assert.deepEqual((await settle(engine,next,config)).scores,expected);assert.equal(calls,1);engine.close();
});
test('complete track scores and manual mode bypass engine; local mode overrides',async()=>{
  let calls=0;const engine=createEngineEnergy({fileStat,run:async()=>{calls++;return {stdout:JSON.stringify(response)}}});
  const supplied={...event,kineticEnergy:0,expressiveEnergy:90};engine.observe(supplied,config);assert.equal(engine.view(supplied,config).status,'idle');
  engine.observe(event,{energySource:'manual'});assert.equal(calls,0);
  const local={...config,energySource:'local'};engine.observe(supplied,local);assert.deepEqual((await settle(engine,supplied,local)).scores,expected);assert.equal(calls,1);
  assert.equal(resolveEnergyScores(supplied,local,expected).kinetic,expected.kinetic);
  assert.equal(resolveEnergyScores(supplied,config,expected).kinetic,0);
  assert.equal(resolveEnergyScores({...event,kineticEnergy:0},config,expected).expressiveSource,'local engine');engine.close();
});
test('incompatible engine diagnostics leave fallback scores intact',async()=>{
  const engine=createEngineEnergy({fileStat,run:async()=>({stdout:JSON.stringify({...response,engineVersion:'0.53.0'})})});engine.observe(event,config);
  assert.equal((await settle(engine,event,config)).status,'unavailable');assert.equal(resolveEnergyScores(event,config,engine.view(event,config).scores).kinetic,20);engine.close();
});
test('stale analysis cannot supply scores to another session',async()=>{
  let release;const engine=createEngineEnergy({fileStat,run:async()=>new Promise(r=>{release=r})});engine.observe(event,config);await wait(5);const stopped={...event,state:'ended'};engine.observe(stopped,config);release({stdout:JSON.stringify(response)});await wait(5);assert.equal(engine.view(stopped,config).scores,null);engine.close();
});
