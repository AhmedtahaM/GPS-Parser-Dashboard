import { describe, expect, it } from 'vitest'
import { buildT51Packet, formatDegrees, utcParts, validateDeviceId } from './t51.js'

const SAMPLE_SENT = new Date(Date.UTC(2026, 11, 17, 9, 0, 10))
const SAMPLE_FIX = { time: '09:00:04', latitude: 31.1845, longitude: 29.8676, heading: 36.49, speedKmh: 12 }
const GS = '\x1d'
// Locks down the current serializer, not what the real receiver accepts.
const SAMPLE_FIELDS = [
  'T51', '^PDS', 'UP', '1', '30657646', '31.1845', 'N', '29.8676', 'E',
  '36.49', '090004', '171226', '', 'E', 'E', '20261217090010',
]
const OPTS = { deviceId: '30657646', now: SAMPLE_SENT }
const fieldsOf = (fix, opts = OPTS) => buildT51Packet(fix, opts).split(GS)

describe('buildT51Packet', () => {
  it('writes the exact wire bytes with a four-field header, empty field and split flag', () => {
    const packet = buildT51Packet(SAMPLE_FIX, OPTS)
    expect(packet).toBe(SAMPLE_FIELDS.join(GS))
    expect([...Buffer.from(packet)].filter((byte) => byte === 0x1d)).toHaveLength(15)
  })

  it('does not transmit the speed reading', () => {
    expect(fieldsOf({ ...SAMPLE_FIX, speedKmh: 99 })).toEqual(SAMPLE_FIELDS)
  })

  it('uses N and E for positive coordinates', () => {
    expect(fieldsOf({ ...SAMPLE_FIX, latitude: 1.5, longitude: 2.25 }).slice(5, 9))
      .toEqual(['01.5000', 'N', '02.2500', 'E'])
  })

  it('uses separate S and W fields for negative coordinates', () => {
    expect(fieldsOf({ ...SAMPLE_FIX, latitude: -31.1845, longitude: -29.8676 }).slice(5, 9))
      .toEqual(['31.1845', 'S', '29.8676', 'W'])
  })

  it('pads degrees to at least two digits and preserves a three-digit longitude', () => {
    expect(fieldsOf({ ...SAMPLE_FIX, latitude: 9.5, longitude: 105 }).slice(5, 9))
      .toEqual(['09.5000', 'N', '105.0000', 'E'])
    expect(formatDegrees(9.5)).toBe('09.5000')
    expect(formatDegrees(-5)).toBe('05.0000')
  })

  it('pads heading to two decimals and wraps angles outside 0 to 360', () => {
    expect(fieldsOf({ ...SAMPLE_FIX, heading: 0 })[9]).toBe('0.00')
    expect(fieldsOf({ ...SAMPLE_FIX, heading: 214.7 })[9]).toBe('214.70')
    expect(fieldsOf({ ...SAMPLE_FIX, heading: 370 })[9]).toBe('10.00')
    expect(fieldsOf({ ...SAMPLE_FIX, heading: -10 })[9]).toBe('350.00')
  })

  it('uses 0.00 when the fix has no course yet', () => {
    expect(fieldsOf({ ...SAMPLE_FIX, heading: null })[9]).toBe('0.00')
  })

  it('takes time from the fix, and date and stamp from UTC even across midnight', () => {
    const fields = fieldsOf({ ...SAMPLE_FIX, time: '23:59:58' }, { ...OPTS, now: new Date(Date.UTC(2027, 0, 2, 0, 0, 1)) })
    expect(fields.slice(10)).toEqual(['235958', '020127', '', 'E', 'E', '20270102000001'])
  })

  it('uses a six-digit time override when one is set', () => {
    expect(fieldsOf(SAMPLE_FIX, { ...OPTS, timeField: '111111' })[10]).toBe('111111')
  })

  it('falls back to the UTC send time if the fix and override have no valid time', () => {
    expect(fieldsOf({ ...SAMPLE_FIX, time: '' }, { ...OPTS, timeField: '123' })[10]).toBe('090010')
  })

  it('uses the custom header as one field and splits the custom flag', () => {
    const fields = fieldsOf(SAMPLE_FIX, { ...OPTS, flag: 'AB', header: 'T51^X' })
    expect(fields).toEqual(['T51^X', ...SAMPLE_FIELDS.slice(4, 13), 'A', 'B', '20261217090010'])
  })

  it('returns null without a position', () => {
    expect(buildT51Packet(null, OPTS)).toBeNull()
    expect(buildT51Packet({ ...SAMPLE_FIX, latitude: null }, OPTS)).toBeNull()
  })

  it('returns null for a bad Device ID', () => {
    expect(buildT51Packet(SAMPLE_FIX, { ...OPTS, deviceId: '123' })).toBeNull()
    expect(buildT51Packet(SAMPLE_FIX, { ...OPTS, deviceId: 'abcd1234' })).toBeNull()
    expect(buildT51Packet(SAMPLE_FIX, { ...OPTS, deviceId: '' })).toBeNull()
  })

  it('adds no newline', () => {
    expect(buildT51Packet(SAMPLE_FIX, OPTS).endsWith('\n')).toBe(false)
  })
})

describe('validateDeviceId', () => {
  it('accepts 4 to 16 digits', () => {
    expect(validateDeviceId('1234')).toEqual({ ok: true, value: '1234' })
    expect(validateDeviceId(' 30657646 ')).toEqual({ ok: true, value: '30657646' })
    expect(validateDeviceId('1234567890123456')).toEqual({ ok: true, value: '1234567890123456' })
  })

  it('rejects letters, symbols, too short and too long', () => {
    expect(validateDeviceId('123').ok).toBe(false)
    expect(validateDeviceId('12345678901234567').ok).toBe(false)
    expect(validateDeviceId('12a4').ok).toBe(false)
    expect(validateDeviceId('12-4').ok).toBe(false)
    expect(validateDeviceId(undefined).ok).toBe(false)
  })
})

describe('utcParts', () => {
  it('gives date, time and stamp in UTC with padding', () => {
    expect(utcParts(new Date(Date.UTC(2026, 0, 5, 3, 4, 9)))).toEqual({
      ddmmyy: '050126',
      hhmmss: '030409',
      stamp: '20260105030409',
    })
  })
})
