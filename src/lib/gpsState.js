// GPS state built from lines read off the serial port. Starts empty: nothing is shown until a line arrives.
import { applySentence, EMPTY_FIX, hasValidPosition, parseNmea } from './nmea.js'

export const TRAIL_LIMIT = 300

export const INITIAL_GPS_STATE = {
  fix: EMPTY_FIX,
  // Every line received since Connect, valid or not.
  lines: 0,
  // True when the latest GGA sentence reported a valid fix.
  hasFix: false,
  // Last valid position: { latitude, longitude, deviceTime, receivedAt, fixLabel, satellites, hdop, altitude }
  lastValid: null,
  // Recent valid positions, oldest first: { lat, lng }
  trail: [],
  // Last GGA line with a valid fix. The server gets this line in NMEA format.
  validGga: null,
  // Counts valid positions, so each one is sent to the server once.
  seq: 0,
}

// Returns the next state for one received line. receivedAt is a time in milliseconds.
export function reduceLine(state, line, receivedAt) {
  const parsed = parseNmea(line)
  const counted = { ...state, lines: state.lines + 1 }
  if (!parsed.ok) return counted

  const fix = applySentence(state.fix, parsed)
  const next = { ...counted, fix }
  if (parsed.type !== 'GGA') return next
  if (!hasValidPosition(parsed)) return { ...next, hasFix: false }

  const { latitude, longitude, time } = parsed.data
  const last = state.trail[state.trail.length - 1]
  const moved = !last || last.lat !== latitude || last.lng !== longitude
  return {
    ...next,
    hasFix: true,
    lastValid: {
      latitude,
      longitude,
      deviceTime: time,
      receivedAt,
      fixLabel: fix.fixLabel,
      satellites: fix.satellites,
      hdop: fix.hdop,
      altitude: fix.altitude,
    },
    trail: moved ? [...state.trail, { lat: latitude, lng: longitude }].slice(-TRAIL_LIMIT) : state.trail,
    validGga: line,
    seq: state.seq + 1,
  }
}
