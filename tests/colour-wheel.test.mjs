import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const setHue = source.match(/function setHue\([^]*?\n}/)[0];
const scheduleStaticUpdate = source.match(/function scheduleStaticUpdate\([^]*?\n}/)[0];
const syncWheelToSelection = source.match(/function syncWheelToSelection\([^]*?\n}/)[0];

test('moving the main colour wheel applies a static hold even in audio response mode', () => {
  let scheduled = 0;
  const context = vm.createContext({
    hue: 0,
    document: { documentElement: { style: { setProperty() {} } } },
    pointer: { style: {} },
    hueValue: {},
    wheel: { setAttribute() {} },
    colourResponseSwatch: { style: {} },
    colourResponseHueValue: {},
    colourResponse: { querySelector: () => ({ value: 'audio' }) },
    selectedIds: () => ['light-1'],
    scheduleStaticUpdate: () => { scheduled += 1; }
  });

  vm.runInContext(setHue, context);
  context.setHue(120, true);

  assert.equal(scheduled, 1);
  assert.equal(context.hue, 120);
});

test('a wheel update does not rebuild controls and discard the pending audio-off choice', () => {
  assert.doesNotMatch(scheduleStaticUpdate, /renderLightsPreservingSelection/);
  assert.match(scheduleStaticUpdate, /updateFixtureCard\(fixture\)/);
});

test('watching one audio-responsive light puts its rendered hue on the wheel without sending a static request', () => {
  const calls = [];
  const fixture = { hue: 287, colourResponse: { mode: 'audio', baseHue: 42 } };
  const context = vm.createContext({
    dragging: false,
    trackedFixture: () => fixture,
    renderEnergyVsMedian() {},
    showTarget() {},
    setHue: (...args) => calls.push(args)
  });
  vm.runInContext(syncWheelToSelection, context);
  context.syncWheelToSelection(true);
  assert.deepEqual(calls, [[287]]);
});

test('mixed selection requires an explicit response choice', () => {
  const inputs = [{value:'off',checked:false},{value:'audio',checked:true}];
  const fixtures = [{id:'a',colourResponse:{mode:'off'}},{id:'b',colourResponse:{mode:'audio'}},{id:'table',kind:'bridge'}];
  let ids=['a','b'];
  const colourResponse={dataset:{},querySelectorAll:()=>inputs};
  const applyResponseButton={};
  const context=vm.createContext({fixtures,selectedIds:()=>ids,colourResponse,applyResponseButton});
  vm.runInContext(source.match(/function syncColourResponseToSelection\([^]*?\n}/)[0],context);
  context.syncColourResponseToSelection();
  assert.equal(colourResponse.dataset.mixed,'true');
  assert.ok(inputs.every(i=>!i.checked));
  assert.equal(applyResponseButton.disabled,true);
  ids=['b']; context.syncColourResponseToSelection();
  assert.equal(inputs[1].checked,true);
  assert.equal(applyResponseButton.disabled,false);
  ids=['table']; context.syncColourResponseToSelection();
  assert.equal(colourResponse.disabled,true);
});

 test('retired controls are absent from dashboard and preview, cortina apply is separate',()=>{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const preview=readFileSync(new URL('../public/preview.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/id="(?:music-director|colour-response-band|colour-response-direction|colour-response-swatch|energy-readout)"/);
  assert.doesNotMatch(preview,/id="mode"/);
  assert.match(html,/id="apply-response"/);
  const responseHandler=source.slice(source.indexOf('applyResponseButton.addEventListener'),source.indexOf('applySelectionSettingsButton.addEventListener'));
  assert.doesNotMatch(responseHandler,/lights-up-colour/);
});
