// Calls into the Rust backend. Errors arrive as "CODE: message" and become Node-style errors.
let invokeImpl = (command, args, options) => globalThis.__TAURI_INTERNALS__.invoke(command, args, options)

export function setInvoke(implementation) { invokeImpl = implementation }

export async function call(command, args, options) {
  try {
    return await invokeImpl(command, args, options)
  } catch (failure) {
    const message = String(failure?.message ?? failure)
    const error = new Error(message)
    const code = /^([A-Z][A-Z0-9_]+): /.exec(message)?.[1]
    if (code) error.code = code
    throw error
  }
}

// Binary responses arrive as ArrayBuffer; binary requests travel as the raw body with headers.
export async function callBytes(command, args) {
  const result = await call(command, args)
  return new Uint8Array(result instanceof ArrayBuffer ? result : result.buffer ?? result)
}

export function callWithBody(command, bytes, headers) {
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const encoded = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, encodeURIComponent(String(value))]))
  return call(command, body, { headers: encoded })
}
