import { describe, expect, it } from 'vitest'
import { buildT51Packet, formatDegrees, utcParts, validateDeviceId } from './t51.js'

const SAMPLE_SENT = new Date(Date.UTC(2026, 11, 17, 9, 0, 10))
const SAMPLE_FIX = { time: '09:00:04', latitude: 31.1845, longitude: 29.8676, heading: 36.49, speedKmh: 12 }
const SAMPLE_RECORD = 'T51^PDSUP130657646' + '31.1845N' + '29.8676E' + '36.49' + '090004' + '171226' + 'EE' + '20261217090010'
const OPTS = { deviceId: '30657646', now: SAMPLE_SENT }

// The record layout: header, device, lat, N/S, lng, E/W, heading, time, date, flag, stamp.
const T51_PATTERN = /^T51\^PDSUP1(\d{4,16})(\d{2}\.\d{4})([NS])(\d{2}\.\d{4})([EW])(\d+\.\d{2})(\d{6})(\d{6})([A-Z]{2})(\d{14})$/

describe('buildT51Packet', () => {
  it('matches the sample record exactly for the sample fix', () => {
    expect(buildT51Packet(SAMPLE_FIX, OPTS)).toBe(SAMPLE_RECORD)
  })

  it('has the same structure as the sample', () => {
    const packet = buildT51Packet(SAMPLE_FIX, OPTS)
    expect(packet).toMatch(T51_PATTERN)
    expect(packet.startsWith('T51^PDSUP1')).toBe(true)
  })

  it('uses N and E for positive coordinates', () => {
    const packet = buildT51Packet({ ...SAMPLE_FIX, latitude: 1.5, longitude: 2.25 }, OPTS)
    expect(packet).toMatch(/01\.5000N02\.2500E/)
  })

  it('uses S and W for negative coordinates', () => {
    const packet = buildT51Packet({ ...SAMPLE_FIX, latitude: -31.1845, longitude: -29.8676 }, OPTS)
    expect(packet).toMatch(/31\.1845S29\.8676W/)
  })

  it('pads the degrees to two digits and keeps four decimals', () => {
    const packet = buildT51Packet({ ...SAMPLE_FIX, latitude: 9.5, longitude: 5 }, OPTS)
    expect(packet).toContain('30657646' + '09.5000N' + '05.0000E')
    expect(formatDegrees(9.5)).toBe('09.5000')
    expect(formatDegrees(-5)).toBe('05.0000')
  })

  it('pads the heading to two decimals and keeps it in 0 to 360', () => {
    expect(buildT51Packet({ ...SAMPLE_FIX, heading: 0 }, OPTS)).toMatch(/29\.8676E0\.00090004/)
    expect(buildT51Packet({ ...SAMPLE_FIX, heading: 214.7 }, OPTS)).toMatch(/29\.8676E214\.70090004/)
    expect(buildT51Packet({ ...SAMPLE_FIX, heading: 370 }, OPTS)).toMatch(/29\.8676E10\.00090004/)
  })

  it('uses 0.00 when the fix has no course yet', () => {
    expect(buildT51Packet({ ...SAMPLE_FIX, heading: null }, OPTS)).toMatch(/29\.8676E0\.00090004/)
  })

  it('takes the time field from the fix, and the date and stamp from UTC', () => {
    const packet = buildT51Packet({ ...SAMPLE_FIX, time: '23:59:58' }, { ...OPTS, now: new Date(Date.UTC(2027, 0, 2, 0, 0, 1)) })
    expect(packet).toBe('T51^PDSUP130657646' + '31.1845N' + '29.8676E' + '36.49' + '235958' + '020127' + 'EE' + '20270102000001')
  })

  it('uses a forced time field when one is set', () => {
    const packet = buildT51Packet(SAMPLE_FIX, { ...OPTS, timeField: '111111' })
    expect(packet).toBe(SAMPLE_RECORD.replace('090004', '111111'))
  })

  it('uses the flag and header from the options', () => {
    const packet = buildT51Packet(SAMPLE_FIX, { ...OPTS, flag: 'AB', header: 'T51^X' })
    expect(packet.startsWith('T51^X30657646')).toBe(true)
    expect(packet).toContain('171226AB20261217')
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
