import { describe, expect, it } from 'vitest'
import { buildCamcoPacket, bytesToHex, cobsEncode, validateAssetId } from './camco.js'

// Independent decoder for checking the encoded wire packet, not a production round-trip helper.
function decodeCobs(frame) {
  const decoded = []
  for (let offset = 0; offset < frame.length;) {
    const blockLength = frame[offset++]
    const end = offset + blockLength - 1
    if (blockLength === 0 || end > frame.length) throw new Error('Invalid COBS block')
    for (; offset < end; offset++) decoded.push(frame[offset])
    if (blockLength < 255 && offset < frame.length) decoded.push(0)
  }
  return Uint8Array.from(decoded)
}

const fix = { latitude: 1.5, longitude: -2.25, heading: 90 }

// Synthetic fixture for the code's current layout. It is not a capture from a real hub.
const decodedPose = [
  0x20, 0x22, 0x08, 0x67, 0x70, 0x73, 0x2d, 0x70, 0x6f, 0x73, 0x65, // gps-pose
  0x2a, 0x20, // 32-byte payload
  0x12, 0x03, 0x49, 0x44, 0x31, // ID1
  0x19, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf8, 0x3f, // latitude, LE float64
  0x21, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0xc0, // longitude, LE float64
  0x29, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80, 0x56, 0x40, // heading, LE float64
]

describe('CAMCO COBS framing', () => {
  it('encodes empty input and preserves embedded, consecutive and trailing zeroes', () => {
    expect([...cobsEncode(Uint8Array.of())]).toEqual([1])
    const input = Uint8Array.of(0, 11, 0, 0, 22, 0)
    const frame = cobsEncode(input)
    expect([...frame]).toEqual([1, 2, 11, 1, 2, 22, 1])
    expect(decodeCobs(frame)).toEqual(input)
  })

  it('starts a new block after a run of 254 nonzero bytes', () => {
    const input = Uint8Array.of(...new Uint8Array(254).fill(0x7e), 0, 0x11)
    const frame = cobsEncode(input)
    expect(frame[0]).toBe(0xff)
    expect(frame.includes(0)).toBe(false)
    expect(decodeCobs(frame)).toEqual(input)
  })

  it('terminates the pose once with 00 and encodes the full tagged little-endian message', () => {
    const packet = buildCamcoPacket(fix, ' ID1 ')
    expect(packet).toBeInstanceOf(Uint8Array)
    expect(packet.at(-1)).toBe(0)
    expect(packet.slice(0, -1).includes(0)).toBe(false)
    expect([...decodeCobs(packet.slice(0, -1))]).toEqual(decodedPose)
  })

  it('sends zero heading when course is missing', () => {
    const packet = buildCamcoPacket({ ...fix, heading: undefined }, 'ID1')
    const decoded = decodeCobs(packet.slice(0, -1))
    expect([...decoded]).toEqual([...decodedPose.slice(0, -8), ...new Uint8Array(8)])
  })

  it('returns no packet for missing or nonfinite coordinates or an invalid asset ID', () => {
    expect(buildCamcoPacket(null, 'ID1')).toBeNull()
    expect(buildCamcoPacket({ ...fix, latitude: NaN }, 'ID1')).toBeNull()
    expect(buildCamcoPacket({ ...fix, longitude: Infinity }, 'ID1')).toBeNull()
    expect(buildCamcoPacket(fix, 'bad id')).toBeNull()
  })

  it('uses lower-case two-digit bridge hex, with spaces only when requested', () => {
    const bytes = Uint8Array.of(0, 1, 0x0a, 0xff)
    expect(bytesToHex(bytes)).toBe('00010aff')
    expect(bytesToHex(bytes, ' ')).toBe('00 01 0a ff')
  })
})

describe('validateAssetId', () => {
  it('trims accepted IDs and checks both ends of the allowed length', () => {
    expect(validateAssetId(' A0._- ')).toEqual({ ok: true, value: 'A0._-' })
    expect(validateAssetId('a').ok).toBe(true)
    expect(validateAssetId('a'.repeat(32)).ok).toBe(true)
    expect(validateAssetId('a'.repeat(33)).ok).toBe(false)
    expect(validateAssetId('  ').ok).toBe(false)
    expect(validateAssetId('é').ok).toBe(false)
  })
})
