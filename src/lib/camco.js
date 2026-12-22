// CAMCO gps-pose packet: a small binary message, COBS-encoded, ended with one 0x00 byte.
// Pure functions only: no browser or bridge calls.
//
// Before COBS:
//   20
//   22 08 "gps-pose"
//   2a <payload length>
//      12 <asset id length> <asset id ascii>
//      19 <latitude double, little-endian, 8 bytes>
//      21 <longitude double, little-endian, 8 bytes>
//      29 <heading double, little-endian, 8 bytes>
// Then the whole message is COBS-encoded and one 0x00 byte is added. That is the packet sent over TCP, as raw
// bytes, with no newline and never converted to text.

export const CAMCO_TOPIC = 'gps-pose'
export const ASSET_ID_DEFAULT = 'itv008'
export const ASSET_ID_MAX = 32

const ASSET_ID = new RegExp(`^[A-Za-z0-9._-]{1,${ASSET_ID_MAX}}$`)

// Returns { ok: true, value } with the trimmed Asset ID, or an error text for the form.
export function validateAssetId(value) {
  const text = String(value ?? '').trim()
  if (!ASSET_ID.test(text)) {
    return {
      ok: false,
      error: `Asset ID must be 1 to ${ASSET_ID_MAX} characters: letters, digits, dot, dash or underscore.`,
    }
  }
  return { ok: true, value: text }
}

const ascii = (text) => Array.from(text, (ch) => ch.charCodeAt(0))

function doubleLE(value) {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setFloat64(0, value, true)
  return Array.from(bytes)
}

// Standard COBS: the output has no 0x00 byte. The final 0x00 is not added here.
export function cobsEncode(input) {
  const out = [0]
  let codeAt = 0
  let code = 1
  for (const byte of input) {
    if (byte === 0) {
      out[codeAt] = code
      codeAt = out.length
      out.push(0)
      code = 1
    } else {
      out.push(byte)
      code += 1
      if (code === 0xff) {
        out[codeAt] = code
        codeAt = out.length
        out.push(0)
        code = 1
      }
    }
  }
  out[codeAt] = code
  return Uint8Array.from(out)
}

// The message before COBS. Returns null when there is no position or the Asset ID is bad.
export function buildCamcoMessage(fix, assetId) {
  if (!fix || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return null
  const id = validateAssetId(assetId)
  if (!id.ok) return null
  const idBytes = ascii(id.value)
  const heading = Number.isFinite(fix.heading) ? fix.heading : 0
  const payload = [
    0x12, idBytes.length, ...idBytes,
    0x19, ...doubleLE(fix.latitude),
    0x21, ...doubleLE(fix.longitude),
    0x29, ...doubleLE(heading),
  ]
  return Uint8Array.from([0x20, 0x22, CAMCO_TOPIC.length, ...ascii(CAMCO_TOPIC), 0x2a, payload.length, ...payload])
}

// The final packet: the COBS-encoded message plus one 0x00 byte. Returns null when there is nothing to send.
export function buildCamcoPacket(fix, assetId) {
  const message = buildCamcoMessage(fix, assetId)
  if (!message) return null
  const encoded = cobsEncode(message)
  const packet = new Uint8Array(encoded.length + 1)
  packet.set(encoded)
  return packet
}

// Bytes as lowercase hex. sep is '' for the compact form sent to the bridge, or ' ' for display.
export function bytesToHex(bytes, sep = '') {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(sep)
}
