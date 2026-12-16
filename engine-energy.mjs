import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { scoreTandaEnergy } from './tanda-energy-scoring.mjs';

const calibration = JSON.parse(readFileSync(new URL('./tanda-energy-calibration.json', import.meta.url), 'utf8'));
const execute = promisify(execFile);
const valid = n => Number.isFinite(n) && n >= 0 && n <= 100;

// One optional child process per active recording; never block the render loop.
// The executable is selected at startup, not by a network request.
export function createEngineEnergy({ executable = 'tango-audio-engine', ffmpeg = 'ffmpeg', run = execute, fileStat = stat } = {}) {
  let key = null, controller = null, generation = 0;
  let snapshot = { status: 'idle', scores: null, error: null };
  const cache = new Map();
  const activeKey = (event, config) => {
    if (!event || event.kind !== 'tango' || ['stopped','ended'].includes(event.state) || config.energySource === 'manual') return null;
    if (config.energySource !== 'local' && valid(event.kineticEnergy) && valid(event.expressiveEnergy)) return null;
    return JSON.stringify([event.sessionId, event.path]);
  };
  function observe(event, config = {}) {
    const next = activeKey(event, config);
    if (next === key) return;
    key = next; const id = ++generation;
    controller?.abort(); controller = null;
    snapshot = { status: next ? 'analysing' : 'idle', scores: null, error: null };
    if (!next) return;
    controller = new AbortController(); const signal = controller.signal;
    const path = event.path;
    void (async () => {
      try {
        const info = await fileStat(path);
        if (!info.isFile()) throw new Error('Audio path is not a regular file');
        if (signal.aborted) return;
        const cacheKey = JSON.stringify([path, info.size, info.mtimeMs, info.ctimeMs]);
        let scores = cache.get(cacheKey);
        if (!scores) {
          const { stdout } = await run(executable, [path, '--policy', calibration.algorithm.enginePolicy, '--candidate', calibration.algorithm.engineCandidate, '--ffmpeg', ffmpeg, '--diagnostics'], { signal, timeout: 120000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', windowsHide: true });
          if (signal.aborted) return;
          const response = JSON.parse(stdout);
          scores = scoreTandaEnergy(response, calibration);
          if (!scores || !valid(scores.kinetic) || !valid(scores.expressive)) throw new Error('Incompatible or unusable diagnostics; expected engine 0.52.0 / model 050-native-candidate-1');
          const after = await fileStat(path);
          if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs) throw new Error('Audio changed during analysis');
          if (signal.aborted) return;
          cache.set(cacheKey, scores);
          if (cache.size > 256) cache.delete(cache.keys().next().value);
        }
        if (id === generation) snapshot = { status: 'ready', scores, error: null };
      } catch (error) {
        if (id !== generation || signal.aborted) return;
        snapshot = { status: 'unavailable', scores: null, error: error.code === 'ENOENT' ? 'Analyser or audio file not found; check TANGO_AUDIO_ENGINE and the audio path' : (error.killed ? 'Analyser timed out' : (error.message || 'Analysis failed').split('\n')[0].slice(0, 240)) };
      }
    })();
  }
  return {
    observe,
    view(event, config = {}) { return key !== null && activeKey(event, config) === key ? snapshot : { status: 'idle', scores: null, error: null }; },
    close() { observe(null); },
  };
}
