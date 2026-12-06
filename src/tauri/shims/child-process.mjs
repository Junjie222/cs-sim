// Process launching goes through dedicated Rust commands. director-files only reaches
// execFile as a fallback for volumes without hard links, which fs_link already handles natively.
export function execFile(_file, _args, _options, callback) {
  const done = typeof _options === 'function' ? _options : callback
  const error = Object.assign(new Error('ENOSYS: child processes are unavailable in the webview'), { code: 'ENOSYS' })
  queueMicrotask(() => done?.(error))
}

export function spawn() {
  throw Object.assign(new Error('ENOSYS: child processes are unavailable in the webview'), { code: 'ENOSYS' })
}

export default { execFile, spawn }
