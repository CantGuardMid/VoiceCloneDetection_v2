import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

function windowsLanAddress() {
  const activeAdapters = Object.entries(networkInterfaces()).map(([name, entries]) => [
    name,
    entries?.find(({ family, address, internal }) => (
      family === 'IPv4' && !internal && !address.startsWith('169.254.')
    )),
  ]);
  const wifi = activeAdapters.find(([name, address]) => address && /\b(wi[- ]?fi|wlan|wireless)\b/i.test(name));
  const ethernet = activeAdapters.find(([name, address]) => address && /^ethernet(?: \d+)?$/i.test(name));
  return (wifi ?? ethernet)?.[1]?.address;
}

const env = { ...process.env };
if (process.platform === 'win32' && !env.REACT_NATIVE_PACKAGER_HOSTNAME && !env.EXPO_PACKAGER_PROXY_URL) {
  const address = windowsLanAddress();
  if (address) env.REACT_NATIVE_PACKAGER_HOSTNAME = address;
}
if (env.REACT_NATIVE_PACKAGER_HOSTNAME) {
  console.log('Expo Go LAN address is ' + env.REACT_NATIVE_PACKAGER_HOSTNAME + '.');
}

const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve('expo/package.json')), 'bin', 'cli');
const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
let flask;
let expo;
let stopping = false;

function stop() {
  stopping = true;
  for (const child of [expo, flask]) {
    if (child?.exitCode === null && child.signalCode === null) child.kill();
  }
}

function pythonExecutable() {
  if (env.VOICE_CHECK_PYTHON) return env.VOICE_CHECK_PYTHON;
  const launcher = process.platform === 'win32' ? 'py' : 'python3';
  const python = spawnSync(launcher, ['-B', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
  if (python.status === 0 && python.stdout?.trim()) return python.stdout.trim();

  if (process.platform === 'win32' && env.LOCALAPPDATA) {
    const runtimes = join(env.LOCALAPPDATA, 'Python');
    if (existsSync(runtimes)) {
      const installed = readdirSync(runtimes)
        .filter(name => /^pythoncore-\d/.test(name))
        .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
        .map(name => join(runtimes, name, 'python.exe'))
        .find(existsSync);
      if (installed) return installed;
    }
  }
  throw new Error('Could not start Python with ' + launcher + '. Check the PC’s Python installation.');
}

function flaskPort(child) {
  child.stderr.pipe(process.stderr);
  const lines = createInterface({ input: child.stderr });
  let timeout;
  return new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('Flask did not start within 30 seconds.')), 30000);
    child.once('error', reject);
    child.once('exit', code => reject(new Error('Flask stopped during startup (exit ' + code + ').')));
    lines.on('line', line => {
      const port = line.match(/Running on http:\/\/127\.0\.0\.1:(\d+)/)?.[1];
      if (port) resolve(port);
    });
  }).finally(() => {
    clearTimeout(timeout);
    lines.close();
    child.stderr.resume();
  });
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);

try {
  if (!env.EXPO_PUBLIC_DETECTOR_URL) {
    flask = spawn(pythonExecutable(), [
      '-B', '-m', 'flask', '--app', 'app:app', 'run', '--host', '127.0.0.1', '--port', '0', '--no-reload',
    ], { cwd: backend, env: { ...env, FLASK_DEBUG: '0' }, stdio: ['ignore', 'inherit', 'pipe'] });
    const port = await flaskPort(flask);
    const response = await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(5000) });
    if (!response.ok || (await response.json()).accepts_phone_recordings !== true) {
      throw new Error('Flask started without phone recording support. Check the project’s backend files.');
    }
    env.VOICE_CHECK_FLASK_PORT = port;
    env.EXPO_PUBLIC_VOICE_CHECK_PROXY = '1';
    console.log('The mobile detector is ready through the Expo Go connection.');
  }

  if (!stopping) {
    expo = spawn(process.execPath, [cli, 'start', '--go', '--lan', ...process.argv.slice(2)], {
      env,
      stdio: 'inherit',
    });
    const [code] = await once(expo, 'exit');
    process.exitCode = code ?? (stopping ? 0 : 1);
  }
} catch (error) {
  if (!stopping) {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  stop();
}
