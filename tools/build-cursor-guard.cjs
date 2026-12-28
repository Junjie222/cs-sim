const { execFileSync } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

if (process.platform === 'win32') {
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const outputDir = path.resolve(__dirname, '..', 'build', 'cursor-guard');
  mkdirSync(outputDir, { recursive: true });
  execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/reference:System.Windows.Forms.dll',
    `/out:${path.join(outputDir, 'Update.exe')}`, path.join(__dirname, 'update-portable.cs')], { stdio: 'inherit' });
  execFileSync(compiler, ['/nologo', '/target:exe', '/platform:x64', '/optimize+',
    `/out:${path.join(outputDir, 'StrafeCursorGuard.exe')}`, path.join(__dirname, 'cursor-guard.cs')], { stdio: 'inherit' });
}
