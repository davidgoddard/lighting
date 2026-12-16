import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { encodeBridgeDmx } from '../bridge-dmx.js';
import { resolveEnergyScores } from '../musical-colour.mjs';

// Exercise the real server and serial monitor with hardware replaced at their boundaries.
const source = readFileSync(new URL('../lighting.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '').replaceAll('import.meta.url', JSON.stringify(new URL('../lighting.js', import.meta.url).href)).replace(/main\(\)\.catch\([\s\S]*$/, '');
function harness() {
  let handler, port, persistedConfig;
  class SerialPort extends EventEmitter {
    static async list() { return [{ path: '/test', vendorId: '1a86' }]; }
    constructor() { super(); port = this; this.writes = []; }
    pipe() { this.parser = new EventEmitter(); return this.parser; }
    open(callback) { this.isOpen = true; callback(); }
    write(data, callback) { this.writes.push(data); callback?.(); }
    close(callback) { this.isOpen = false; this.emit('close'); callback?.(); }
  }
  const context = vm.createContext({
    process: { argv: [], cwd: () => '/tmp' }, URL, Buffer, performance, console,
    setTimeout, clearTimeout, setInterval, clearInterval, SerialPort,
    ReadlineParser: class {}, encodeBridgeDmx, resolveEnergyScores,
    readFile: async () => JSON.stringify(persistedConfig),
    writeFile: async (_path, contents) => { persistedConfig = JSON.parse(contents); },
    offsetHue: (hue, offset) => (hue + offset + 360) % 360,
    createServer: callback => { handler = callback; return { once() {} }; }
  });
  vm.runInContext(source + '\nglobalThis.api = {createWebServer, createExternalMasterMonitor, validateConfig, createFixtureState, createModeState, fixtureOutput, renderUniverse, applyMusicMotion, transitionHue, transitionProgress, releaseMusicTransitions, musicCanDriveHue, updateMode, setIndividualMode, tableMasterTransition};', context);
  return { api: context.api, port: () => port,
    setPersistedConfig: value => { persistedConfig = structuredClone(value); },
    persistedConfig: () => persistedConfig,
    request: async (path, body) => {
    const request = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method: body ? 'POST' : 'GET', url: path });
    let status, result;
    const response = { setHeader() {}, writeHead(code) { status = code; }, end(text) { result = JSON.parse(text); } };
    const pending = handler(request, response);
    await pending;
    return { status, result };
  }};
}

test('only music response mode persists; legacy hue, direction and band migrate away', async () => {
  const h = harness();
  const sourceConfig = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url)));
  const untouchedResponse = { mode: sourceConfig.fixtures[1].colourResponse?.mode ?? 'off' };
  sourceConfig.fixtures[0].colourResponse = { mode:'audio', band:'vu', direction:'clockwise', baseHue:123 };
  sourceConfig.music.director = 'loudness';
  h.setPersistedConfig(sourceConfig);
  const config = h.api.validateConfig(sourceConfig);
  assert.deepEqual(JSON.parse(JSON.stringify(config.fixtures[0].colourResponse)), {mode:"audio"});
  assert.equal(config.music.director, undefined);
  const states = config.fixtures.slice(0, 2).map(fixture => h.api.createFixtureState(config, fixture, 0));
  const mode = h.api.createModeState(config, 0);
  const externalMaster = { tableLeader: () => null, tableFixture: () => [] };
  h.api.createWebServer(config, states, mode, {}, externalMaster);

  const changed = await h.request('/api/colour-response', {
    fixtureIds: [states[0].fixture.id], mode: 'audio', band: 'bass',
    direction: 'clockwise', baseHue: 725
  });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.result.assignment,
    {mode:'audio'});
  assert.deepEqual(h.persistedConfig().fixtures[0].colourResponse,
    {mode:'audio'});

  const restarted = h.api.validateConfig(h.persistedConfig());
  const restoredState = h.api.createFixtureState(config, restarted.fixtures[0], 0);
  assert.deepEqual(JSON.parse(JSON.stringify(restoredState.colourResponse)),
    {mode:'audio'});
  assert.deepEqual(JSON.parse(JSON.stringify(restarted.fixtures[1].colourResponse)),
    untouchedResponse);
});

test('loudness smoothing is validated and survives partial music setting updates', async () => {
  const h = harness();
  const sourceConfig = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url)));
  h.setPersistedConfig(sourceConfig);
  const config = h.api.validateConfig(sourceConfig);
  const states = config.fixtures.slice(0, 1).map(fixture => h.api.createFixtureState(config, fixture, 0));
  h.api.createWebServer(config, states, h.api.createModeState(config, 0), {},
    { tableLeader: () => null, tableFixture: () => [] });
  const changed = await h.request('/api/music', { avDelayMs: 275 });
  assert.equal(changed.status, 200);
  assert.equal(changed.result.music.loudnessSmoothingSeconds, sourceConfig.music.loudnessSmoothingSeconds ?? 1.2);
  assert.equal(changed.result.music.colourTransitionSeconds, 3);
  assert.equal(h.persistedConfig().music.loudnessSmoothingSeconds, sourceConfig.music.loudnessSmoothingSeconds ?? 1.2);
  assert.throws(() => h.api.validateConfig({ ...sourceConfig,
    music: { ...sourceConfig.music, loudnessSmoothingSeconds: 10.1 } }),
  /loudnessSmoothingSeconds/);
});

test('pulse sensitivity persists independently and validates bounds', async () => {
  const h=harness();
  const sourceConfig=JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url)));
  h.setPersistedConfig(sourceConfig);
  const config=h.api.validateConfig(sourceConfig);
  assert.equal(config.music.pulseSensitivity,2);
  const states=config.fixtures.slice(0,1).map(f=>h.api.createFixtureState(config,f,0));
  h.api.createWebServer(config,states,h.api.createModeState(config,0),{}, {tableLeader:()=>null,tableFixture:()=>[]});
  const changed=await h.request('/api/music',{pulseSensitivity:0,expressiveSensitivity:1.5});
  assert.equal(changed.status,200);
  assert.equal(changed.result.music.pulseSensitivity,0);
  const again=await h.request('/api/music',{expressiveSensitivity:.5});
  assert.equal(again.result.music.pulseSensitivity,0);
  assert.equal(h.api.validateConfig(h.persistedConfig()).music.pulseSensitivity,0);
  assert.throws(()=>h.api.validateConfig({...sourceConfig,music:{pulseSensitivity:2.1}}),/pulseSensitivity/);
});

test('bridge-only commands, mixed selection validation, and disconnection', async () => {
  const h = harness();
  const config = { ...JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))), externalMaster: {enabled:true, vendorId:0x1a86, baudRate:115200, scanSeconds:5} };
  const mode = {name:'individual', masterTransition:{fromHue:0, toHue:0, startedAt:performance.now(), durationMs:1000}};
  const monitor = h.api.createExternalMasterMonitor(config, [], mode);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.port().writes[0], 'BRIDGE?\n');
  assert.equal(monitor.tableFixture().length, 0, 'legacy firmware must not expose controls');
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  const dmx = { fixture:{id:'floor-1',name:'Floor',address:1}, staticHue:42, pairLeaderId:null,
    transition:{fromHue:42,toHue:60,startedAt:performance.now(),durationMs:1000} };
  h.api.createWebServer(config, [dmx], mode, {}, monitor);
  const initialState = (await h.request('/api/state')).result;
  assert.ok(initialState.fixtures, JSON.stringify(initialState));
  assert.equal(initialState.fixtures.at(-1).kind, 'bridge');
  const selected = { fixtureIds:['@table-lights'], hue:120 };
  assert.equal((await h.request('/api/static', selected)).status, 200);
  assert.equal(h.port().writes.at(-1), 'STATIC 120\n');
  assert.equal(mode.name, 'individual', 'table commands must not change DMX master mode');
  assert.equal(monitor.tableFixture()[0].mode, 'static');
  assert.equal(dmx.staticHue, 42, 'unselected DMX fixture must stay unchanged');
  assert.equal((await h.request('/api/static', {...selected, fixtureIds:['@table-lights','floor-1'], hue:90})).status, 200);
  assert.equal(dmx.staticHue, 90);
  const count = h.port().writes.length;
  assert.equal((await h.request('/api/static', {...selected, fixtureIds:['@table-lights','missing']})).status, 400);
  assert.equal((await h.request('/api/static', {...selected, hue:'bad'})).status, 400);
  assert.equal(h.port().writes.length, count);
  assert.equal((await h.request('/api/wander', {fixtureIds:['@table-lights']})).status, 200);
  assert.equal(h.port().writes.at(-1), 'WANDER\n');
  assert.equal((await h.request('/api/pair', {fixtureIds:['@table-lights','missing']})).status, 400);
  await monitor.close();
  assert.equal(monitor.tableFixture().length, 0);
  assert.equal((await h.request('/api/static', selected)).status, 400);
});

test('combined bridge shares USB for DMX and table control, gates legacy firmware, and rejects stale connections', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const monitor = h.api.createExternalMasterMonitor(config, [], h.api.createModeState(config, 0));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(monitor.openDmxTransport(), null);
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  assert.equal(monitor.openDmxTransport(), null);
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0,"dmxProtocol":1}');
  const output = monitor.openDmxTransport();
  await output.send(Buffer.from([255, 165, 90, 10]));
  assert.deepEqual(h.port().writes.at(-1), encodeBridgeDmx(Buffer.from([255, 165, 90, 10])));
  await monitor.setTableColour(120);
  await output.send(Buffer.from([50]));
  assert.equal(h.port().writes.at(-2), 'STATIC 120\n');
  await output.close();
  assert.ok(h.port().isOpen, 'output wrapper must not close the shared port');
  await monitor.close();
  await assert.rejects(output.send(Buffer.alloc(512)), /disconnected/);
  assert.equal(monitor.openDmxTransport(), null);
});

test('mixed pairs follow a DMX leader, support control from either member, and unpair cleanly', async () => {
  const h = harness();
  const config = { ...JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))), externalMaster: {enabled:true, vendorId:0x1a86, baudRate:115200, scanSeconds:5} };
  const now = performance.now();
  const mode = {name:'individual', masterTransition:{fromHue:0,toHue:0,startedAt:now,durationMs:1000}};
  const states = ['a','b','c'].map((id, i) => ({fixture:{id,name:id,address:i+1}, staticHue:30+i*60, pairLeaderId:null,
    transition:{fromHue:0,toHue:100,startedAt:now,durationMs:10000}}));
  const monitor = h.api.createExternalMasterMonitor(config, states, mode);
  await new Promise(resolve => setImmediate(resolve));
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  h.api.createWebServer(config, states, mode, {}, monitor);
  const pair = await h.request('/api/pair', {fixtureIds:['@table-lights','a']});
  assert.equal(pair.status, 200);
  assert.equal(pair.result.leaderId, 'a');
  assert.equal(monitor.tableFixture()[0].pairLeaderId, 'a');
  assert.equal(h.port().writes.at(-1), 'STATIC 30\n');
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  await monitor.syncTablePair(now+1000);
  assert.equal(h.port().writes.at(-1), 'STATIC 30\n', 'bridge reboot reasserts paired colour');
  assert.equal((await h.request('/api/static', {fixtureIds:['@table-lights'],hue:180})).status, 200);
  assert.equal(states[0].staticHue, 180);
  assert.equal(states[1].staticHue, 90, 'unselected DMX fixture stays unchanged');
  const dmxChange = await h.request('/api/static', {fixtureIds:['a'],hue:240});
  assert.ok(dmxChange.result.updated.includes('@table-lights'));
  assert.equal(h.port().writes.at(-1), 'STATIC 240\n');
  const resumed = await h.request('/api/wander', {fixtureIds:['@table-lights']});
  assert.equal(resumed.status, 200);
  assert.equal(states[0].staticHue, null);
  assert.equal(monitor.tableFixture()[0].mode, 'wander');
  states[0].transition = {fromHue:0,toHue:100,startedAt:now,durationMs:10000};
  await monitor.syncTablePair(now+5000, true);
  assert.equal(h.port().writes.at(-1), 'STATIC 50\n');
  const writes = h.port().writes.length;
  await monitor.syncTablePair(now+5010);
  assert.equal(h.port().writes.length, writes, 'follow updates are throttled');
  // Extend the pair, then remove its leader: tables follow the remaining DMX member.
  assert.equal((await h.request('/api/pair', {fixtureIds:['a','b']})).status, 200);
  assert.equal((await h.request('/api/unpair', {fixtureIds:['a']})).status, 200);
  assert.equal(monitor.tableFixture()[0].pairLeaderId, 'b');
  assert.equal((await h.request('/api/unpair', {fixtureIds:['@table-lights']})).status, 200);
  assert.equal(monitor.tableFixture()[0].pairLeaderId, null);
  assert.equal(states[1].pairLeaderId, null);
  assert.equal(h.port().writes.at(-1), 'WANDER\n');
  const count = h.port().writes.length;
  await monitor.syncTablePair(now+6000, true);
  assert.equal(h.port().writes.length, count, 'unpaired tables are no longer driven');
  await monitor.close();
});

test('table music master rate-limits destinations, handles kicks and returns to autonomous mode', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const mode = h.api.createModeState(config, 0); mode.name = 'master';
  const monitor = h.api.createExternalMasterMonitor(config, [], mode);
  await new Promise(resolve => setImmediate(resolve));
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":40}');
  const ordinary = {effectiveTransitionSeconds:8,character:.4,structure:{mode:'NORMAL'},kick:{triggered:false}};
  const transition = {fromHue:40,toHue:120,startedAt:1000,durationMs:8000};
  assert.equal(await monitor.syncMusicMaster(transition, ordinary, 1000), true);
  assert.match(h.port().writes.at(-1), /^MASTER [\d.]+ 8000\n$/);
  const count = h.port().writes.length;
  assert.equal(await monitor.syncMusicMaster(transition, ordinary, 1100), false);
  assert.equal(h.port().writes.length, count, 'ordinary frames must be deduplicated');
  const kick = {...ordinary, structure:{mode:'START'}, kick:{triggered:true,transitionSeconds:.55}};
  const kickTransition = {fromHue:50,toHue:240,startedAt:1300,durationMs:550};
  assert.equal(await monitor.syncMusicMaster(kickTransition, kick, 1300), true);
  assert.match(h.port().writes.at(-1), /^MASTER 240 550\n$/);
  assert.equal(await monitor.holdMusicMaster(80, 1500), true);
  assert.match(h.port().writes.at(-1), /^MASTER [\d.]+ 90000\n$/);
  assert.equal(await monitor.holdMusicMaster(80, 1600), false, 'pause hold is sent once');
  assert.equal(await monitor.releaseMusicMaster(), true);
  assert.equal(h.port().writes.at(-1), 'WANDER\n');
  const ordinaryMaster = {fromHue:80,toHue:170,startedAt:1700,durationMs:5000};
  assert.equal(await monitor.syncMusicMaster(ordinaryMaster, null, 1800), true,
    'master mode must mirror DMX even without a ready music intent');
  assert.match(h.port().writes.at(-1), /^MASTER 170 4900\n$/);
  await monitor.close();
  assert.equal(await monitor.syncMusicMaster(transition, ordinary, 2000), false, 'disconnect is harmless');
});

test('table master follows the colour rendered by the per-light audio controller', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const states = config.fixtures.slice(0, 2).map(fixture => h.api.createFixtureState(config, fixture, 0));
  states[0].colourResponse = {mode:'audio',band:'all',baseHue:0};
  const mode = h.api.createModeState(config, 0);
  mode.name = 'master';
  mode.masterTransition = {fromHue:10,toHue:20,startedAt:0,durationMs:10000};
  const controls = {
    mode,
    masterBrightness: config.masterBrightness,
    audioColourLook: {look:{hue:210,fixtureHues:{[states[0].fixture.id]:210}}}
  };
  const transition = h.api.tableMasterTransition(config, states, mode, controls, 5000);
  assert.equal(transition.toHue, 210, 'bridge target must use the visible DMX master hue');
  assert.equal(transition.durationMs, 250);
  assert.notEqual(transition.toHue, mode.masterTransition.toHue,
    'the dormant wander target must not be sent while the director renders DMX');
});

test('audio colour enters and exits through a shortest-path crossfade', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const states = [h.api.createFixtureState(config, config.fixtures[0], 0)];
  states[0].colourResponse = {mode:'audio',band:'all',direction:'counterclockwise',baseHue:0};
  states[0].transition = {fromHue:350,toHue:350,startedAt:0,durationMs:1000};
  const controls = {
    mode: h.api.createModeState(config, 0), masterBrightness: 255,
    audioColourLook: {look:{hue:10,fixtureHues:{[states[0].fixture.id]:10}}},
    audioColourAmount: .5
  };
  assert.equal(h.api.fixtureOutput(config, states, states[0], 0, controls).hue, 0,
    'halfway blend crosses red by the shortest path');
  controls.audioColourAmount = 0;
  assert.equal(h.api.fixtureOutput(config, states, states[0], 0, controls).hue, 350);
  controls.audioColourAmount = 1;
  assert.equal(h.api.fixtureOutput(config, states, states[0], 0, controls).hue, 10);
});

test('music master mode gives every automatic DMX fixture one shared trajectory', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const states = config.fixtures.slice(0, 3).map((fixture, index) => {
    const state = h.api.createFixtureState(config, fixture, 0);
    state.transition = {fromHue:index * 90,toHue:index * 90 + 30,startedAt:0,durationMs:10000};
    return state;
  });
  const mode = h.api.createModeState(config, 0); mode.name = 'master';
  const intent = {effectiveTransitionSeconds:8,character:.4,structure:{mode:'NORMAL'},kick:{triggered:false}};
  h.api.applyMusicMotion(config, states, mode, 1000, intent, () => 160);
  const normalizedTargets = states.map(state => ((state.transition.toHue % 360) + 360) % 360);
  assert.ok(normalizedTargets.every(target => Math.abs(target - normalizedTargets[0]) < 1e-9));
  h.api.applyMusicMotion(config, states, mode, 2000, intent, () => 260);
  assert.ok(states.every(state => state.transition.progress === states[0].transition.progress));
});

test('master entry and exit use protected subtle blend periods', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const states = config.fixtures.slice(0, 3).map((fixture, index) => {
    const state = h.api.createFixtureState(config, fixture, 0);
    state.transition = {fromHue:index * 80,toHue:index * 80 + 30,startedAt:0,durationMs:10000};
    return state;
  });
  const mode = h.api.createModeState(config, 0);
  mode.individualUntil = 0;
  h.api.updateMode(config, states, mode, 1000);
  assert.equal(mode.name, 'master');
  assert.ok(mode.masterTransition.durationMs >= 2000 && mode.masterTransition.durationMs <= 5000);
  assert.equal(mode.masterTransition.easing, 'smoothstep');
  const normalizedEntryTargets = states.map(state => ((state.transition.toHue % 360) + 360) % 360);
  assert.ok(normalizedEntryTargets.every(target => Math.abs(target - normalizedEntryTargets[0]) < 1e-9));
  assert.ok(states.every(state => state.transition.easing === 'smoothstep'));
  const entryTarget = mode.masterTransition.toHue;
  const intent = {effectiveTransitionSeconds:.5,character:1,structure:{mode:'START'},
    kick:{triggered:true,retargeted:false,transitionSeconds:.25}};
  h.api.applyMusicMotion(config, states, mode, 1100, intent, () => 300);
  assert.equal(mode.masterTransition.toHue, entryTarget, 'music must not replace the entry blend');

  const exitAt = 2000;
  h.api.setIndividualMode(config, states, mode, exitAt);
  assert.equal(mode.name, 'individual');
  for (const state of states) {
    assert.ok(state.transition.durationMs >= 2000 && state.transition.durationMs <= 10000);
    assert.equal(state.transition.easing, 'smoothstep');
    assert.equal(state.transition.masterExit, true);
  }
  const exitTargets = states.map(state => state.transition.toHue);
  h.api.applyMusicMotion(config, states, mode, exitAt + 100, intent, () => 300);
  assert.deepEqual(states.map(state => state.transition.toHue), exitTargets,
    'music must not replace independent exit blends');
});

test('paired DMX renders changing ESP master colours after releasing a static hold', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const now = performance.now();
  const states = [h.api.createFixtureState(config, config.fixtures[0], now)];
  const id = states[0].fixture.id;
  const mode = h.api.createModeState(config, now);
  const controls = {masterBrightness:255, mode};
  const monitor = h.api.createExternalMasterMonitor(config, states, mode);
  await new Promise(resolve => setImmediate(resolve));
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  h.api.createWebServer(config, states, mode, controls, monitor);
  await h.request('/api/static', {fixtureIds:[id],hue:10});
  await h.request('/api/pair', {fixtureIds:[id,'@table-lights']});
  h.port().parser.emit('data', 'UDP: 120,5000,1,true');
  assert.equal(mode.name, 'master');
  assert.equal(states[0].staticHue, 10, 'master messages must respect the user static hold');
  const held = h.api.renderUniverse(config, states, performance.now(), controls);
  const response = await h.request('/api/wander', {fixtureIds:['@table-lights']});
  assert.equal(response.status, 200);
  assert.equal(states[0].staticHue, null);
  assert.equal(states[0].transition.toHue, 120);
  const end = states[0].transition.startedAt + states[0].transition.durationMs;
  const following = h.api.renderUniverse(config, states, end, controls);
  assert.notDeepEqual(following, held, 'actual DMX channel data must change');
  const start = states[0].fixture.address - 1;
  const channels = states[0].fixture.type.channels;
  assert.equal(following[start + channels.green - 1], 255);
  assert.equal(following[start + channels.red - 1], 0);
  await monitor.syncTablePair(end, true);
  assert.equal(h.port().writes.at(-1), 'STATIC 120\n');
  await monitor.close();
});

test('music timing advances smooth independent DMX hues without moving static fixtures', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const now = 1000;
  const states = config.fixtures.slice(0, 2).map(fixture => h.api.createFixtureState(config, fixture, now));
  states[0].transition = {fromHue: 10, toHue: 130, startedAt: now, durationMs: 30000};
  states[1].transition = {fromHue: 220, toHue: 340, startedAt: now, durationMs: 30000};
  const mode = h.api.createModeState(config, now);
  mode.name = 'individual';
  const controls = {masterBrightness:255, mode, musicIntent:{brightness:.7,saturation:.96,influence:1,accent:null}};
  const intent = {effectiveTransitionSeconds:4, targetTransitionSeconds:4, kick:{triggered:false,retargeted:false}};
  h.api.applyMusicMotion(config, states, mode, now, intent);
  const initial = h.api.renderUniverse(config, states, now, controls);
  h.api.applyMusicMotion(config, states, mode, now + 1000, intent);
  const later = h.api.renderUniverse(config, states, now + 1000, controls);
  assert.notDeepEqual([...later], [...initial], 'music must change successive DMX frames');
  assert.equal(states[0].transition.easing, 'linear');
  assert.notEqual(h.api.transitionHue(states[0].transition, now + 1000), h.api.transitionHue(states[1].transition, now + 1000));
  states[1].staticHue = 42;
  const held = h.api.renderUniverse(config, states, now + 1000, controls);
  h.api.applyMusicMotion(config, states, mode, now + 2000, intent);
  const heldLater = h.api.renderUniverse(config, states, now + 2000, controls);
  const address = states[1].fixture.address - 1;
  assert.deepEqual([...heldLater.subarray(address, address + 3)], [...held.subarray(address, address + 3)]);
});

test('changing musical duration preserves hue continuity and forward progress', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const state = h.api.createFixtureState(config, config.fixtures[0], 0);
  state.transition = {fromHue:355,toHue:370,startedAt:0,durationMs:10000};
  const mode = h.api.createModeState(config, 0); mode.name='individual';
  const slow = {effectiveTransitionSeconds:20,targetTransitionSeconds:20,kick:{triggered:false,retargeted:false}};
  const picker = () => 10;
  h.api.applyMusicMotion(config,[state],mode,0,slow,picker);
  h.api.applyMusicMotion(config,[state],mode,1000,slow,picker);
  const before = h.api.transitionHue(state.transition,1000), progress = h.api.transitionProgress(state.transition,1000);
  const fast = {effectiveTransitionSeconds:4,targetTransitionSeconds:4,kick:{triggered:false,retargeted:false}};
  h.api.applyMusicMotion(config,[state],mode,1025,fast,picker);
  const after = h.api.transitionHue(state.transition,1025);
  assert.ok(after >= before && after - before < 1, 'duration change must move smoothly forward');
  assert.ok(h.api.transitionProgress(state.transition,1025) > progress);
  assert.ok(after > 355 && after < 370, 'wraparound follows the short 15 degree path');
});

test('strong kick commits to a fresh rapid target until the transition completes', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const state = h.api.createFixtureState(config, config.fixtures[0], 0);
  state.transition = {fromHue:0,toHue:20,startedAt:0,durationMs:20000};
  const mode = h.api.createModeState(config, 0); mode.name = 'individual';
  const kick = {effectiveTransitionSeconds:12,targetTransitionSeconds:18,
    kick:{triggered:true,retargeted:false,transitionSeconds:.6}};
  h.api.applyMusicMotion(config,[state],mode,1000,kick,() => 120);
  assert.equal(state.transition.toHue, 120);
  assert.equal(state.transition.durationMs, 600);
  assert.equal(state.transition.easing, 'easeOutQuad');
  const ordinary = {effectiveTransitionSeconds:18,targetTransitionSeconds:18,kick:{triggered:false,retargeted:false}};
  h.api.applyMusicMotion(config,[state],mode,1100,ordinary,() => 240);
  assert.equal(state.transition.toHue, 120, 'following analysis frames must not replace the kick target');
  assert.equal(state.transition.durationMs, 600, 'following analysis frames must not lengthen the kick');
});

test('state exposes the final RGB used by web emulation', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const states = [h.api.createFixtureState(config, config.fixtures[0], 0)];
  const mode = h.api.createModeState(config, 0);
  const controls = {masterBrightness:255, mode, musicIntent:{brightness:.4,saturation:1,influence:1,accent:null}};
  h.api.createWebServer(config, states, mode, controls, {}, null);
  const state = await h.request('/api/state');
  assert.deepEqual(Object.keys(state.result.fixtures[0].finalRgb), ['red','green','blue']);
});

test('strong drama completes several deterministic colour destinations in twenty seconds', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const state = h.api.createFixtureState(config, config.fixtures[0], 0);
  state.transition = {fromHue:0,toHue:90,startedAt:0,durationMs:30000};
  const mode = h.api.createModeState(config, 0); mode.name='individual';
  const intent = {effectiveTransitionSeconds:4,targetTransitionSeconds:4,kick:{triggered:false,retargeted:false}};
  const targets = [180,270,20,120,220,320]; let picked = 0, previousHue = 0;
  const picker = () => targets[picked++ % targets.length];
  for (let now = 0; now <= 20_000; now += 25) {
    h.api.applyMusicMotion(config,[state],mode,now,intent,picker);
    const hue = h.api.transitionHue(state.transition,now);
    const delta = Math.abs((((hue - previousHue) % 360) + 540) % 360 - 180);
    assert.ok(delta < 3, `frame-to-frame hue movement must stay smooth, got ${delta}`);
    previousHue = hue;
  }
  assert.ok(picked >= 4, `expected several fresh destinations, got ${picked}`);
});

test('music hue driving follows playback readiness even while table master mode is active', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const mode = h.api.createModeState(config, 0);
  config.music.enabled = true;
  assert.equal(h.api.musicCanDriveHue(config, mode, 'PAUSED'), false);
  mode.externalControlled = true;
  assert.equal(h.api.musicCanDriveHue(config, mode, 'READY'), true);
});

test('calibration pulse overrides every DMX fixture with one full-brightness colour', () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const states = config.fixtures.map(fixture => h.api.createFixtureState(config, fixture, 0));
  const controls = {
    masterBrightness: 32,
    mode: h.api.createModeState(config, 0),
    calibration: {
      active: true,
      pulseDurationMs: 120,
      pulses: [{ at: 1000, colour: { red: 0, green: 255, blue: 0 } }]
    }
  };
  const universe = h.api.renderUniverse(config, states, 1100, controls);
  for (const state of states) {
    const start = state.fixture.address - 1;
    const channels = state.fixture.type.channels;
    assert.equal(universe[start + channels.red - 1], 0);
    assert.equal(universe[start + channels.green - 1], 255);
    assert.equal(universe[start + channels.blue - 1], 0);
    if (channels.brightness) assert.equal(universe[start + channels.brightness - 1], 255);
  }

  const blackout = h.api.renderUniverse(config, states, 1300, controls);
  for (const state of states) {
    const start = state.fixture.address - 1;
    const channels = state.fixture.type.channels;
    assert.equal(blackout[start + channels.red - 1], 0);
    assert.equal(blackout[start + channels.green - 1], 0);
    assert.equal(blackout[start + channels.blue - 1], 0);
    if (channels.brightness) assert.equal(blackout[start + channels.brightness - 1], 0);
  }
});


test('combined bridge shares USB for DMX and table control, gates legacy firmware, and rejects stale connections', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const monitor = h.api.createExternalMasterMonitor(config, [], h.api.createModeState(config, 0));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(monitor.openDmxTransport(), null);
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  assert.equal(monitor.openDmxTransport(), null);
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0,"dmxProtocol":1}');
  const output = monitor.openDmxTransport();
  await output.send(Buffer.from([255, 165, 90, 10]));
  assert.deepEqual(h.port().writes.at(-1), encodeBridgeDmx(Buffer.from([255, 165, 90, 10])));
  await monitor.setTableColour(120);
  await output.send(Buffer.from([50]));
  assert.equal(h.port().writes.at(-2), 'STATIC 120\n');
  await output.close();
  assert.ok(h.port().isOpen, 'output wrapper must not close the shared port');
  await monitor.close();
  await assert.rejects(output.send(Buffer.alloc(512)), /disconnected/);
  assert.equal(monitor.openDmxTransport(), null);
});

test('lights-up state retains full fade level and cortina RGB after the fade finishes', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  const now = performance.now();
  const mode = h.api.createModeState(config, now);
  const fixture = config.fixtures[0];
  const state = h.api.createFixtureState(config, fixture, now);
  mode.lightsUp = true;
  mode.lightsUpTransition = { from: 0, to: 1, startedAt: now - 6000, durationMs: 3000 };
  mode.lightsUpLastCommand = { up:true, source:'web /api/lights', at:'test' };
  h.api.createWebServer(config, [state], mode, { masterBrightness:255 }, { tableFixture:()=>[] });
  const result = await h.request('/api/state');
  assert.equal(result.status, 200);
  assert.equal(result.result.lightsUp, true);
  assert.equal(result.result.lightsUpFadeLevel, 1);
  assert.equal(result.result.lightsUpLastCommand.source, 'web /api/lights');
  assert.equal(result.result.fixtures[0].finalRgb.red, fixture.lightsUpColour.red);
  assert.equal(result.result.fixtures[0].finalRgb.green, fixture.lightsUpColour.green);
  assert.equal(result.result.fixtures[0].finalRgb.blue, fixture.lightsUpColour.blue);
});

test('cortina output to DMX and the table bridge waits for the configured AV delay', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  config.music.avDelayMs = 30;
  const mode = h.api.createModeState(config, performance.now());
  const monitor = h.api.createExternalMasterMonitor(config, [], mode);
  await new Promise(resolve => setImmediate(resolve));
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  h.api.createWebServer(config, [], mode, {}, monitor);
  const before = performance.now();
  const pending = h.request('/api/lights', {up:true});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(mode.lightsUp, false, 'DMX must not begin its fade before the delay');
  assert.notEqual(h.port().writes.at(-1), '1\n', 'bridge command must not precede the audio cue');
  const result = await pending;
  assert.ok(performance.now() - before >= 25);
  assert.equal(result.result.up, true);
  assert.equal(mode.lightsUp, true);
  assert.equal(h.port().writes.at(-1), '1\n');
  await monitor.close();
});

test('the web-page cortina switch bypasses AV delay as a live override', async () => {
  const h = harness();
  const config = h.api.validateConfig(JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url))));
  config.music.avDelayMs = 5000;
  const mode = h.api.createModeState(config, performance.now());
  const monitor = h.api.createExternalMasterMonitor(config, [], mode);
  await new Promise(resolve => setImmediate(resolve));
  h.port().parser.emit('data', 'TABLE: {"static":false,"hue":0}');
  h.api.createWebServer(config, [], mode, {}, monitor);
  const before = performance.now();
  const result = await h.request('/api/lights', {up:true, immediate:true});
  assert.ok(performance.now() - before < 100, 'operator override should not wait for AV delay');
  assert.equal(result.result.up, true);
  assert.equal(mode.lightsUp, true);
  assert.equal(h.port().writes.at(-1), '1\n');
  await monitor.close();
});
