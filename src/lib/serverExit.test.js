import { describe, expect, it } from 'vitest'
import {
  terminatorFor,
  BRIDGE_DOWN_TEXT,
  STATUS_BRIDGE_DOWN,
  buildJsonPacket,
  buildPacket,
  FORMAT_OPTIONS,
  retryDelayMs,
  shouldRetry,
  statusForBridgeState,
  statusForError,
  testResultText,
  validateBridgeUrl,
  validateHost,
  validatePort,
} from './serverExit.js'

const FIX = {
  time: '12:35:19',
  latitude: 48.1173,
  longitude: 11.5167,
  fixLabel: 'GPS fix',
  fixMode: '3D',
  satellites: 8,
  hdop: 0.9,
  speedKmh: 10.2,
  heading: 54.7,
}

describe('buildJsonPacket', () => {
  it('writes the agreed JSON fields', () => {
    expect(JSON.parse(buildJsonPacket(FIX))).toEqual({
      time: '12:35:19',
      lat: 48.1173,
      lng: 11.5167,
      speed_kmh: 10.2,
      heading: 54.7,
      satellites: 8,
      fix: 'GPS fix',
      hdop: 0.9,
    })
  })

  it('uses null for missing values', () => {
    const packet = JSON.parse(buildJsonPacket({ ...FIX, speedKmh: undefined, hdop: null }))
    expect(packet.speed_kmh).toBeNull()
    expect(packet.hdop).toBeNull()
  })

  it('returns null without a position', () => {
    expect(buildJsonPacket({ ...FIX, latitude: null })).toBeNull()
    expect(buildJsonPacket(null)).toBeNull()
  })
})

describe('buildPacket', () => {
  it('forwards the raw GGA line in NMEA format', () => {
    const gga = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47'
    expect(buildPacket('nmea', FIX, gga)).toBe(gga)
    expect(buildPacket('nmea', FIX, '')).toBeNull()
  })

  it('uses the JSON packet in JSON format', () => {
    expect(buildPacket('json', FIX, 'ignored')).toBe(buildJsonPacket(FIX))
  })
})

describe('T51 packet and line ending', () => {
  const T51_FIX = { time: '09:00:04', latitude: 31.1845, longitude: 29.8676, heading: 36.49, speedKmh: 12 }
  const OPTS = { deviceId: '30657646', now: new Date(Date.UTC(2026, 11, 17, 9, 0, 10)) }

  it('builds the T51 record from the fix', () => {
    const record = [
      'T51', '^PDS', 'UP', '1', '30657646', '31.1845', 'N', '29.8676', 'E',
      '36.49', '090004', '171226', '', 'E', 'E', '20261217090010',
    ].join('\x1d')
    expect(buildPacket('t51', T51_FIX, '', OPTS)).toBe(record)
  })

  it('gives no newline for T51 unless the setting is on, and a newline for JSON and NMEA', () => {
    expect(terminatorFor('t51')).toBe('')
    expect(terminatorFor('t51', false)).toBe('')
    expect(terminatorFor('t51', true)).toBe('\n')
    expect(terminatorFor('json')).toBe('\n')
    expect(terminatorFor('nmea', false)).toBe('\n')
  })

  it('offers T51 as a send format', () => {
    expect(FORMAT_OPTIONS.map((o) => o.value)).toContain('t51')
  })
})

describe('statusForError', () => {
  it('maps a refused connection', () => {
    expect(statusForError('ECONNREFUSED')).toBe('Connection Refused')
  })

  it('maps unreachable network errors', () => {
    expect(statusForError('EHOSTUNREACH')).toBe('Server Unreachable')
    expect(statusForError('ENETUNREACH')).toBe('Server Unreachable')
    expect(statusForError('ETIMEDOUT')).toBe('Server Unreachable')
  })

  it('maps a no route message to unreachable', () => {
    expect(statusForError(undefined, 'connect: No route to host')).toBe('Server Unreachable')
  })
})

describe('statusForBridgeState', () => {
  it('maps bridge states to status text', () => {
    expect(statusForBridgeState('refused')).toBe('Connection Refused')
    expect(statusForBridgeState('unreachable')).toBe('Server Unreachable')
    expect(statusForBridgeState('error')).toBe('Server Unreachable')
    expect(statusForBridgeState('stopped')).toBe('Not Forwarding')
    expect(statusForBridgeState('connected')).toBeNull()
  })
})

describe('input checks', () => {
  it('accepts IPv4 and host names', () => {
    expect(validateHost('192.168.1.20')).toEqual({ ok: true, value: '192.168.1.20' })
    expect(validateHost('fleet.example.com')).toEqual({ ok: true, value: 'fleet.example.com' })
  })

  it('rejects an empty or malformed host', () => {
    expect(validateHost('').ok).toBe(false)
    expect(validateHost('256.1.1.1').ok).toBe(false)
    expect(validateHost('bad host').ok).toBe(false)
  })

  it('accepts ports 1 to 65535 only', () => {
    expect(validatePort('1')).toEqual({ ok: true, value: 1 })
    expect(validatePort('65535')).toEqual({ ok: true, value: 65535 })
    expect(validatePort('0').ok).toBe(false)
    expect(validatePort('65536').ok).toBe(false)
    expect(validatePort('12a').ok).toBe(false)
    expect(validatePort('').ok).toBe(false)
  })

  it('accepts only ws and wss bridge addresses', () => {
    expect(validateBridgeUrl('ws://127.0.0.1:8787').ok).toBe(true)
    expect(validateBridgeUrl('http://127.0.0.1:8787').ok).toBe(false)
    expect(validateBridgeUrl('not a url').ok).toBe(false)
  })

  it('trims spaces around the IP and port before checking', () => {
    expect(validateHost('  10.0.0.5 ')).toEqual({ ok: true, value: '10.0.0.5' })
    expect(validatePort(' 8080 ')).toEqual({ ok: true, value: 8080 })
  })

  it('rejects IP text that is not a full IPv4 address', () => {
    expect(validateHost('10.0.0').ok).toBe(false)
    expect(validateHost('10.0.0.1.5').ok).toBe(false)
    expect(validateHost('10.0.0.256').ok).toBe(false)
    expect(validateHost('-10.0.0.1').ok).toBe(false)
  })

  it('rejects ports that are not whole numbers', () => {
    expect(validatePort('-1').ok).toBe(false)
    expect(validatePort('80.5').ok).toBe(false)
    expect(validatePort('1 2').ok).toBe(false)
    expect(validatePort(null).ok).toBe(false)
  })
})

describe('testResultText', () => {
  it('gives a plain result for each bridge state', () => {
    expect(testResultText('connected')).toMatch(/^Connected\./)
    expect(testResultText('refused')).toMatch(/^Refused\./)
    expect(testResultText('unreachable')).toMatch(/^Unreachable or timed out\./)
    expect(testResultText('error')).toMatch(/^Connection error\./)
  })

  it('treats an unknown state as a connection error', () => {
    expect(testResultText('something-new')).toBe(testResultText('error'))
    expect(testResultText(undefined)).toBe(testResultText('error'))
  })

  it('does not show raw error codes to the member', () => {
    for (const state of ['connected', 'refused', 'unreachable', 'error']) {
      expect(testResultText(state)).not.toMatch(/E[A-Z]{3,}/)
    }
  })
})

describe('bridge not running text', () => {
  it('says in plain words that the bridge is not running', () => {
    expect(STATUS_BRIDGE_DOWN).toBe('Bridge Not Running')
    expect(BRIDGE_DOWN_TEXT).toMatch(/^Bridge not running\./)
  })
})

describe('retryDelayMs', () => {
  it('waits 2 s, 4 s, 8 s, 16 s and then 30 s at most', () => {
    expect(retryDelayMs(1)).toBe(2000)
    expect(retryDelayMs(2)).toBe(4000)
    expect(retryDelayMs(3)).toBe(8000)
    expect(retryDelayMs(4)).toBe(16000)
    expect(retryDelayMs(5)).toBe(30000)
    expect(retryDelayMs(50)).toBe(30000)
  })

  it('treats a missing or bad attempt number as the first retry', () => {
    expect(retryDelayMs(0)).toBe(2000)
    expect(retryDelayMs(-3)).toBe(2000)
    expect(retryDelayMs(undefined)).toBe(2000)
  })
})

describe('shouldRetry', () => {
  it('retries only a session that was turned on and had connected', () => {
    expect(shouldRetry({ args: {}, live: true })).toBe(true)
  })

  it('does not retry a session that never connected', () => {
    expect(shouldRetry({ args: {}, live: false })).toBe(false)
  })

  it('does not retry when forwarding was never turned on or was stopped', () => {
    expect(shouldRetry(null)).toBe(false)
    expect(shouldRetry(undefined)).toBe(false)
  })
})
