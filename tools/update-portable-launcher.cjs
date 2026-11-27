const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

if (process.platform === 'win32') {
  const directory = path.resolve(__dirname, '../release');
  const executable = path.join(directory, `cs-sim-${version}-Windows-x64.exe`);
  const shortcut = path.join(directory, 'Play cs-sim.lnk');
  const staged = path.join(directory, `.launcher-${randomUUID()}.lnk`);
  if (!fs.statSync(executable).isFile()) throw new Error('The portable build is missing.');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$link = (New-Object -ComObject WScript.Shell).CreateShortcut($env:VSOURCE_LINK_STAGE)",
    "$link.TargetPath = $env:VSOURCE_LINK_EXE",
    "$link.WorkingDirectory = [IO.Path]::GetDirectoryName($env:VSOURCE_LINK_EXE)",
    "$link.Description = 'Play cs-sim'",
    "$link.Save()",
  ].join('\n');
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      env: { ...process.env, VSOURCE_LINK_STAGE: staged, VSOURCE_LINK_EXE: executable },
    });
    fs.renameSync(staged, shortcut);
  } finally {
    fs.rmSync(staged, { force: true });
  }
}
