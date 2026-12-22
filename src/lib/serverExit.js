// Server Exit helpers: input checks, packet builder and status mapping.

import { buildT51Packet } from './t51.js'

export const DEFAULT_BRIDGE_URL = 'ws://127.0.0.1:8787'
export const LOG_LIMIT = 100
export const RETRY_FIRST_MS = 2000
export const RETRY_MAX_MS = 30000
export const PROTOCOL_OPTIONS = [
  { value: 'TCP', label: 'TCP' },
  { value: 'UDP', label: 'UDP' },
]
export const FORMAT_OPTIONS = [
  { value: 'json', label: 'JSON' },
  { value: 'nmea', label: 'NMEA' },
  { value: 't51', label: 'T51' },
  { value: 'camco', label: 'CAMCO gps-pose' },
]
export const INTERVAL_OPTIONS = [
  { value: '1', label: '1 sec' },
  { value: '5', label: '5 sec' },
  { value: '10', label: '10 sec' },
]

export const STATUS_NOT_FORWARDING = 'Not Forwarding'
export const STATUS_UNREACHABLE = 'Server Unreachable'
export const STATUS_REFUSED = 'Connection Refused'
export const STATUS_BRIDGE_DOWN = 'Bridge Not Running'
export const STATUS_PORT_IN_USE = 'Port Already In Use'
export const BRIDGE_DOWN_TEXT = 'Bridge not running. Start the bridge on this computer first, then press Test connection.'
export const BUSY_TEXT = 'Another dashboard page is already connected to the bridge. Close it, then try again.'
export const CONNECTION_LOST_TEXT = 'Connection lost. The dashboard will reconnect by itself. Press Stop Forwarding to cancel.'

// Plain result text for the Test connection button. The bridge reports timeouts as unreachable.
const TEST_RESULT_TEXT = {
  connected: 'Connected. The server accepted the test connection. Nothing was sent.',
  refused: 'Refused. The server turned the connection down. Check the IP address and port.',
  unreachable: 'Unreachable or timed out. The server did not answer. Check the IP address, the port and the network.',
  error: 'Connection error. Check the IP address and port, then test again.',
  portfree: 'Port is free. This computer can listen here for the hub. Nothing was sent.',
  inuse: 'This port is already in use on this computer. Close the program using it, or change the Server Port.',
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/
const UNREACHABLE_CODES = ['EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT']

export function validateHost(value) {
  const text = String(value ?? '').trim()
  if (!text) return { ok: false, error: 'Enter the server IP address.' }
  // Number-only dotted text must be a real IPv4 address.
  const numeric = /^[\d.]+$/.test(text)
  if (IPV4.test(text) || (!numeric && HOSTNAME.test(text))) return { ok: true, value: text }
  return { ok: false, error: 'Enter an IPv4 address or a host name.' }
}

export function validatePort(value) {
  const text = String(value ?? '').trim()
  if (!/^\d+$/.test(text)) return { ok: false, error: 'Port must be a number from 1 to 65535.' }
  const port = Number(text)
  if (port < 1 || port > 65535) return { ok: false, error: 'Port must be a number from 1 to 65535.' }
  return { ok: true, value: port }
}

export function validateBridgeUrl(value) {
  try {
    const url = new URL(String(value ?? '').trim())
    if (url.protocol === 'ws:' || url.protocol === 'wss:') return { ok: true, value: url.href }
  } catch {
    // not a URL
  }
  return { ok: false, error: 'Bridge address must start with ws:// or wss://.' }
}

// Wait before retry number attempt (1 for the first): 2 s, 4 s, 8 s and so on, never more than 30 s.
export function retryDelayMs(attempt) {
  const n = Number.isInteger(attempt) && attempt > 1 ? attempt : 1
  return Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (n - 1))
}

// Retry only when forwarding was turned on and had connected before the link dropped.
// A session that never connected, or was stopped (null), gets no retry.
export function shouldRetry(session) {
  return Boolean(session && session.live === true)
}

// Maps a socket error code (and message) to the status line text.
export function statusForError(code, message = '') {
  if (code === 'ECONNREFUSED') return STATUS_REFUSED
  if (UNREACHABLE_CODES.includes(code) || /no route/i.test(message)) return STATUS_UNREACHABLE
  return STATUS_UNREACHABLE
}

// Maps a bridge status reply to the status line text, or null for "connected".
export function statusForBridgeState(state) {
  if (state === 'connected') return null
  if (state === 'stopped') return STATUS_NOT_FORWARDING
  if (state === 'refused') return STATUS_REFUSED
  if (state === 'inuse') return STATUS_PORT_IN_USE
  return STATUS_UNREACHABLE
}

// Plain text for a test result. Unknown states count as a connection error.
export function testResultText(state) {
  return Object.prototype.hasOwnProperty.call(TEST_RESULT_TEXT, state) ? TEST_RESULT_TEXT[state] : TEST_RESULT_TEXT.error
}

// One JSON packet from the latest fix. Returns null when there is no position.
export function buildJsonPacket(fix) {
  if (!fix || fix.latitude === null || fix.longitude === null) return null
  return JSON.stringify({
    time: fix.time ?? null,
    lat: fix.latitude,
    lng: fix.longitude,
    speed_kmh: fix.speedKmh ?? null,
    heading: fix.heading ?? null,
    satellites: fix.satellites ?? null,
    fix: fix.fixLabel ?? null,
    hdop: fix.hdop ?? null,
  })
}

// Builds the text to send: JSON from the fix, the raw GGA line for NMEA, or the T51 record (see t51.js).
export function buildPacket(format, fix, ggaLine, t51Opts = {}) {
  if (format === 'nmea') return ggaLine || null
  if (format === 't51') return buildT51Packet(fix, t51Opts)
  return buildJsonPacket(fix)
}

// The line ending the bridge adds after each packet. JSON and NMEA always get a newline.
// T51 gets none unless the t51Newline setting is on. The bridge accepts only '' or '\n'.
export function terminatorFor(format, t51Newline = false) {
  if (format === 't51') return t51Newline === true ? '\n' : ''
  // CAMCO is binary: the bridge adds no line ending to it.
  if (format === 'camco') return ''
  return '\n'
}
