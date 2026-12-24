// Python for the tests of the converter scripts in tools/: which one to run, and why a test has to be skipped without it.
import { spawnSync } from 'node:child_process';

export const python = process.env.PYTHON || (process.platform === 'win32' ? 'python.exe' : 'python3');

/** Why Python scripts using `modules` cannot run on this PC, as a test's `skip` option: false when they can. */
export function pythonMissing(...modules) {
  const probe = 'import importlib.util, sys; print(" ".join(name for name in sys.argv[1:] if importlib.util.find_spec(name) is None))';
  const result = spawnSync(python, ['-c', probe, ...modules], { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) return `Python was not found (${python}); set PYTHON to its path to run this test`;
  const missing = result.stdout.trim();
  return missing ? `Python has no ${missing.replaceAll(' ', ' or ')}; install it with pip to run this test` : false;
}
