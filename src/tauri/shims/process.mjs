// The parts of Node's process global the pack readers touch. env is filled from Rust at startup.
import { cwd } from './path.mjs'

export const process = {
  env: {},
  pid: 0,
  platform: 'win32',
  cwd,
  nextTick: (callback, ...args) => queueMicrotask(() => callback(...args)),
}
