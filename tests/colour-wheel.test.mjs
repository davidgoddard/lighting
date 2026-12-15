import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const setHue = source.match(/function setHue\([^]*?\n}/)[0];
const scheduleStaticUpdate = source.match(/function scheduleStaticUpdate\([^]*?\n}/)[0];
const syncWheelToSelection = source.match(/function syncWheelToSelection\([^]*?\n}/)[0];
const renderEnergyVsMedian = source.match(/function renderEnergyVsMedian\([^]*?\n}/)[0];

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

test('watching one audio-responsive light puts its rendered hue on the wheel without changing its base', () => {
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
  assert.deepEqual(calls, [[287, false, false]]);
});

test('audio energy readout is signed relative to the selected range median', () => {
  const energyReadout = { hidden: true };
  const energyVsMedian = {};
  const context = vm.createContext({ energyReadout, energyVsMedian });
  vm.runInContext(renderEnergyVsMedian, context);
  context.renderEnergyVsMedian({ colourResponse: { mode: 'audio' }, energyVsMedian: 10.4 });
  assert.equal(energyReadout.hidden, false);
  assert.equal(energyVsMedian.value, '+10%');
  context.renderEnergyVsMedian({ colourResponse: { mode: 'audio' }, energyVsMedian: -19.6 });
  assert.equal(energyVsMedian.value, '−20%');
  context.renderEnergyVsMedian({ colourResponse: { mode: 'off' }, energyVsMedian: 5 });
  assert.equal(energyReadout.hidden, true);
});
