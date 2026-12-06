const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');

function createCursorGuard(window, executable) {
  let helper;
  let enabled = false;

  function setActive(active) {
    if (!active && !helper) return;
    if (active && !helper) {
      if (!existsSync(executable)) return;
      const handle = window.getNativeWindowHandle();
      const nativeHandle = handle.length >= 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE());
      const child = spawn(executable, [nativeHandle.toString(16), String(process.pid)], {
        windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'],
      });
      helper = child;
      const cleanup = () => {
        if (helper !== child) return;
        helper = undefined;
        enabled = false;
      };
      child.on('error', cleanup);
      child.on('exit', cleanup);
      child.stdin.on('error', cleanup);
    }
    if (enabled === active || !helper?.stdin.writable) return;
    enabled = active;
    helper.stdin.write(active ? 'lock\n' : 'unlock\n');
  }

  return { setActive, close() {
    setActive(false);
    helper?.stdin.end();
  } };
}

module.exports = { createCursorGuard };
