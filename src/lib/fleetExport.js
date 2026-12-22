// Fleet export helpers: read a Camco Parser table export, build one JSON body, and POST it to the server.
// No address or key is written here. The caller passes them in, usually from environment variables.

export const ENV_URL = 'TMT_FLEET_SERVER_URL'
export const ENV_KEY = 'TMT_FLEET_API_KEY'
export const SEND_TIMEOUT_MS = 15000

// Table columns as shown in the Camco Parser grid. Keys are the header names with spaces and underscores removed, lower case.
const COLUMNS = {
  id: 'id',
  ytid: 'yt_id',
  timestamp: 'timestamp',
  longitude: 'longitude',
  latitude: 'latitude',
  bearing: 'bearing',
  posx: 'pos_x',
  posy: 'pos_y',
  speed: 'speed',
}
const REQUIRED = ['id', 'timestamp', 'longitude', 'latitude']

const headerKey = (text) => String(text ?? '').replace(/[\s_]+/g, '').toLowerCase()

function splitLine(line, delimiter) {
  return line.split(delimiter).map((cell) => cell.trim())
}

// Empty or non-numeric text gives null for the optional columns.
function optionalNumber(text) {
  if (text === undefined || text === '') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

// Required coordinates: null when empty, NaN when not a number.
function toNumber(text) {
  if (text === undefined || text === '') return null
  return Number(text)
}

// Reads a tab or comma separated table with a header row. Returns { rows, skipped } or throws when the header is wrong.
export function parseFleetTable(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
  if (lines.length === 0) throw new Error('The file is empty.')

  const delimiter = lines[0].includes('\t') ? '\t' : ','
  const header = splitLine(lines[0], delimiter).map(headerKey)
  const missing = REQUIRED.filter((name) => !header.includes(name))
  if (missing.length > 0) {
    throw new Error(`The header row is missing: ${missing.join(', ')}.`)
  }

  const rows = []
  const skipped = []
  lines.slice(1).forEach((line, index) => {
    const lineNo = index + 2
    const cells = splitLine(line, delimiter)
    const raw = {}
    header.forEach((name, col) => {
      if (COLUMNS[name]) raw[COLUMNS[name]] = cells[col] ?? ''
    })

    const latitude = toNumber(raw.latitude)
    const longitude = toNumber(raw.longitude)
    if (!raw.id) return skipped.push({ line: lineNo, reason: 'missing ID' })
    if (!raw.timestamp) return skipped.push({ line: lineNo, reason: 'missing timestamp' })
    if (!Number.isFinite(latitude) || latitude === null || latitude < -90 || latitude > 90) {
      return skipped.push({ line: lineNo, reason: 'latitude is not valid' })
    }
    if (!Number.isFinite(longitude) || longitude === null || longitude < -180 || longitude > 180) {
      return skipped.push({ line: lineNo, reason: 'longitude is not valid' })
    }

    rows.push({
      id: raw.id,
      yt_id: raw.yt_id || null,
      timestamp: raw.timestamp,
      longitude,
      latitude,
      bearing: optionalNumber(raw.bearing),
      pos_x: optionalNumber(raw.pos_x),
      pos_y: optionalNumber(raw.pos_y),
      speed: optionalNumber(raw.speed),
    })
  })
  return { rows, skipped }
}

// One JSON body for the server. The timestamp is sent as it appears in the export, with no time zone guessed.
export function buildFleetBody(rows, sentAt = new Date()) {
  return JSON.stringify({
    source: 'camco-parser',
    sent_at: sentAt.toISOString(),
    count: rows.length,
    rows,
  })
}

// Reads the endpoint and optional key from environment variables. Throws a plain message when the address is missing or wrong.
export function readFleetConfig(env = process.env) {
  const url = String(env[ENV_URL] ?? '').trim()
  if (!url) throw new Error(`Set ${ENV_URL} to the server address first.`)
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${ENV_URL} is not a valid address.`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${ENV_URL} must start with http:// or https://.`)
  }
  const apiKey = String(env[ENV_KEY] ?? '').trim()
  return { url: parsed.href, apiKey: apiKey || null }
}

// Sends the body with POST. Errors never include the key or the server's reply text.
export async function sendFleetBody({ url, apiKey, body, fetchImpl = fetch, timeoutMs = SEND_TIMEOUT_MS }) {
  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  let response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new Error('The server did not answer in time. Check the address and the network.')
    }
    throw new Error('Could not reach the server. Check the address and the network.')
  }
  if (!response.ok) {
    throw new Error(`The server refused the data (HTTP ${response.status}).`)
  }
  return { status: response.status }
}
