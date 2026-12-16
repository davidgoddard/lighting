import { access, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const input = process.argv[2];
if (!input || process.argv.length !== 3) {
  console.error('Usage: node scripts/configure-tango-engine.mjs /path/to/tango-audio-engine');
  process.exit(1);
}
try {
  const executable = resolve(input);
  const calibration = JSON.parse(await readFile(new URL('../tanda-energy-calibration.json', import.meta.url), 'utf8'));
  await access(executable, constants.X_OK);
  const { stdout } = await promisify(execFile)(executable, ['--version'], { timeout: 10000, maxBuffer: 65536 });
  const expected = calibration.algorithm.engineVersion;
  const version = stdout.trim().match(/^tango-audio-engine\s+(\S+)/)?.[1];
  if (version !== expected) throw new Error(`Expected Tango Audio Engine ${expected}; received ${stdout.trim() || 'unknown version'}`);
  const configPath = new URL('../config.json', import.meta.url);
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  config.tangoAudioEngine = executable;
  const temporary = new URL(`../config.json.engine-setup-${process.pid}.tmp`, import.meta.url);
  try {
    await writeFile(temporary, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, configPath);
  } finally { await unlink(temporary).catch(() => {}); }
  console.log(`Configured Tango Audio Engine ${expected}: ${executable}`);
  console.log('Start Lighting and select Automatic or Local Tango Audio Engine in Energy scores.');
} catch (error) {
  console.error(`Configuration failed: ${error.message}`);
  process.exitCode = 1;
}
