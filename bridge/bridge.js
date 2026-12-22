// Local bridge.
import net from 'node:net'
import dgram from 'node:dgram'
import http from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { loadSettings, saveSettings, SETTINGS_FILE } from './settingsStore.js'

const HOST = process.env.HOST || '127.0.0.1'
const PORT = Number(process.env.PORT || 8787)
const LOCAL_HOSTS = ['127.0.0.1', 'localhost']
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean)
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/
const TIMEOUT_MS = 5000
const MAX_PAYLOAD = 8192
const RX_LIMIT = 1024
const UNREACHABLE = ['EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN']
const TEXT = {
  connected: 'Connected.',
  refused: 'Connection refused by the server.',
  unreachable: 'Server unreachable.',
  error: 'Connection error.',
  stopped: 'Stopped.',
  portfree: 'Port is free.',
  inuse: 'This port is already in use on this computer. Close the program using it, or change the Server Port.',
}

if (!LOCAL_HOSTS.includes(HOST)) {
  console.error('Refusing to start: the bridge only binds to this computer.')
  process.exit(1)
}

const originOk = (origin) => !origin || LOCAL_ORIGIN.test(origin) || EXTRA_ORIGINS.includes(origin)
const reply = (ws, obj) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(obj))
const isUdp = (sock) => sock instanceof dgram.Socket
const stateFor = (err) => {
  if (err.code === 'ECONNREFUSED') return 'refused'
  if (UNREACHABLE.includes(err.code) || /no route/i.test(err.message)) return 'unreachable'
  return 'error'
}

function checkTarget(msg) {
  const port = Number(msg.port)
  if (typeof msg.host !== 'string' || !/^[A-Za-z0-9.:-]{1,253}$/.test(msg.host)) return 'Server address is not valid.'
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'Port must be 1 to 65535.'
  if (msg.protocol !== 'TCP' && msg.protocol !== 'UDP') return 'Protocol must be TCP or UDP.'
  return null
}

function closeSock(sock) {
  try {
    if (isUdp(sock)) sock.close()
    else sock.destroy()
  } catch {
    // already closed
  }
}

// Opens TCP or UDP socket
function connectSocket(protocol, host, port) {
  return new Promise((resolve, reject) => {
    const udp = protocol === 'UDP'
    const sock = udp
      ? dgram.createSocket(net.isIPv6(host) ? 'udp6' : 'udp4')
      : net.createConnection({ host, port })
    let settled = false
    const timer = setTimeout(() => fail(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), TIMEOUT_MS)
    function fail(err) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      closeSock(sock)
      reject(err)
    }
    function ready() {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(sock)
    }
    sock.on('error', fail)
    if (udp) sock.connect(port, host, ready)
    else sock.once('connect', ready)
  })
}

const MAX_SETTINGS_BYTES = 4096

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

// Reads a JSON body and refuses anything larger than the settings limit.
async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_SETTINGS_BYTES) throw Object.assign(new Error('too large'), { status: 413 })
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// Small local API for the saved settings: GET reads them, PUT saves the fields it is sent.
async function handleHttp(req, res) {
  const { origin } = req.headers
  if (!originOk(origin)) return sendJson(res, 403, { ok: false, error: 'Origin not allowed.' })
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.writeHead(204)
    return res.end()
  }
  if (req.url !== '/settings') return sendJson(res, 404, { ok: false, error: 'Not found.' })
  if (req.method === 'GET') return sendJson(res, 200, { ok: true, settings: loadSettings(SETTINGS_FILE) })
  if (req.method !== 'PUT') return sendJson(res, 405, { ok: false, error: 'Method not allowed.' })
  let patch
  try {
    patch = await readJson(req)
  } catch (err) {
    return sendJson(res, err.status || 400, { ok: false, error: 'Settings are not valid.' })
  }
  try {
    return sendJson(res, 200, { ok: true, settings: saveSettings(SETTINGS_FILE, patch) })
  } catch (err) {
    console.error(`settings save failed: ${err.code || 'unknown'}`)
    return sendJson(res, 500, { ok: false, error: 'Could not save the settings file.' })
  }
}

const server = http.createServer((req, res) => {
  handleHttp(req, res).catch(() => {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'Something went wrong.' })
  })
})
const wss = new WebSocketServer({
  server,
  maxPayload: MAX_PAYLOAD * 2,
  verifyClient: ({ origin }) => originOk(origin),
})

let active = null
let link = null

function report(ws, state) {
  console.log(`${new Date().toISOString()} state: ${state}`)
  reply(ws, { type: 'status', state, error: TEXT[state] })
}

function closeLink() {
  if (!link) return
  const old = link
  link = null
  if (old.server) {
    // Listening mode: close the listener and the hub connection.
    try {
      old.server.close()
    } catch {
      // already closed
    }
  }
  if (old.sock) closeSock(old.sock)
}

// Why a hub connection ended, in plain words.
function dropReason(hadError, err) {
  if (err) return `error ${err.code || 'unknown'}`
  return hadError ? 'connection error' : 'closed by the hub'
}

// CAMCO listening mode: the hub connects to us. A TCP server is opened on the port; the first bytes
// the hub sends and every later byte are passed to the dashboard as hex.
function startListening(ws, msg) {
  const port = Number(msg.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return reply(ws, { type: 'status', state: 'error', error: 'Port must be 1 to 65535.' })
  }
  if (msg.protocol !== 'TCP') {
    return reply(ws, { type: 'status', state: 'error', error: 'CAMCO listens on TCP. Set Protocol to TCP.' })
  }
  closeLink()
  const current = { server: null, sock: null, err: null, terminator: '', binary: true, listen: true }
  const srv = net.createServer((sock) => {
    // One hub at a time: a new connection replaces the old one.
    if (current.sock) closeSock(current.sock)
    current.sock = sock
    const ip = String(sock.remoteAddress || 'unknown').replace(/^::ffff:/, '')
    console.log(`${new Date().toISOString()} hub connected: ${ip}`)
    reply(ws, { type: 'hub', event: 'connected', ip })
    sock.on('data', (buf) => reply(ws, { type: 'rx', hex: Buffer.from(buf).subarray(0, RX_LIMIT).toString('hex') }))
    let sockErr = null
    sock.on('error', (err) => {
      sockErr = err
    })
    sock.once('close', (hadError) => {
      if (current.sock === sock) current.sock = null
      const reason = dropReason(hadError, sockErr)
      console.log(`${new Date().toISOString()} hub disconnected: ${reason}`)
      reply(ws, { type: 'hub', event: 'disconnected', ip, reason })
    })
  })
  current.server = srv
  srv.on('error', (err) => {
    console.error(`listen error: ${err.code || 'unknown'}`)
    if (link === current) link = null
    try {
      srv.close()
    } catch {
      // not listening
    }
    if (current.sock) closeSock(current.sock)
    report(ws, err.code === 'EADDRINUSE' ? 'inuse' : 'error')
  })
  link = current
  srv.listen(port, '0.0.0.0', () => {
    if (link !== current) return
    console.log(`${new Date().toISOString()} listening on port ${port}`)
    reply(ws, { type: 'status', state: 'listening', port })
  })
}

async function startLink(ws, msg) {
  if (msg.listen === true) return startListening(ws, msg)
  const problem = checkTarget(msg)
  if (problem) return reply(ws, { type: 'status', state: 'error', error: problem })
  // Line ending added after each packet. Only '' (none, used for T51) or a newline; default is a newline.
  const terminator = msg.terminator === undefined ? '\n' : msg.terminator
  if (terminator !== '' && terminator !== '\n') {
    return reply(ws, { type: 'status', state: 'error', error: 'Line ending must be none or a newline.' })
  }
  closeLink()
  try {
    const binary = msg.binary === true
    const current = { sock: await connectSocket(msg.protocol, msg.host, Number(msg.port)), err: null, terminator, binary }
    link = current
    // Binary mode (CAMCO): bytes the server sends back are passed to the dashboard as hex.
    if (binary) {
      const onRx = (buf) => reply(ws, { type: 'rx', hex: Buffer.from(buf).subarray(0, RX_LIMIT).toString('hex') })
      current.sock.on(isUdp(current.sock) ? 'message' : 'data', onRx)
    }
    current.sock.on('error', (err) => {
      current.err = err
      console.error(`link error: ${err.code || 'unknown'}`)
      if (link === current && isUdp(current.sock)) report(ws, stateFor(err))
    })
    current.sock.once('close', () => {
      if (link !== current || isUdp(current.sock)) return
      link = null
      report(ws, current.err ? stateFor(current.err) : 'error')
    })
    report(ws, 'connected')
  } catch (err) {
    console.error(`start failed: ${err.code || 'unknown'}`)
    report(ws, stateFor(err))
  }
}

function sendDone(ws) {
  return (err) => {
    if (err) console.error(`send failed: ${err.code || 'unknown'}`)
    reply(ws, err ? { type: 'ack', ok: false, error: 'Could not send to the server.' } : { type: 'ack', ok: true })
  }
}

function writeLine(ws, payload) {
  if (!link) return reply(ws, { type: 'ack', ok: false, error: 'Not forwarding. Start first.' })
  if (typeof payload !== 'string' || payload.length > MAX_PAYLOAD) {
    return reply(ws, { type: 'ack', ok: false, error: 'Payload is not valid text.' })
  }
  // The packet goes out exactly as given, plus the line ending chosen at start (none for T51 by default).
  const text = `${payload}${link.terminator}`
  if (isUdp(link.sock)) link.sock.send(text, sendDone(ws))
  else link.sock.write(text, sendDone(ws))
}

// Binary packet (CAMCO): the payload arrives as hex or base64 and is written as raw bytes.
// No text encoding and no line ending are added.
function writeBinary(ws, msg) {
  if (!link) return reply(ws, { type: 'ack', ok: false, error: 'Not forwarding. Start first.' })
  if (link.listen && !link.sock) return reply(ws, { type: 'ack', ok: false, error: 'Waiting for the hub to connect.' })
  const { payload, encoding } = msg
  const valid =
    typeof payload === 'string' &&
    payload.length > 0 &&
    payload.length <= MAX_PAYLOAD &&
    ((encoding === 'hex' && /^([0-9a-fA-F]{2})+$/.test(payload)) ||
      (encoding === 'base64' && payload.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(payload)))
  if (!valid) return reply(ws, { type: 'ack', ok: false, error: 'Payload is not valid binary.' })
  const bytes = Buffer.from(payload, encoding)
  if (isUdp(link.sock)) link.sock.send(bytes, sendDone(ws))
  else link.sock.write(bytes, sendDone(ws))
}

// CAMCO test: this computer waits for the hub, so the test only checks that the port can be opened.
function testListen(ws, msg) {
  const port = Number(msg.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return reply(ws, { type: 'status', state: 'error', error: 'Port must be 1 to 65535.' })
  }
  const probe = net.createServer()
  probe.once('error', (err) => report(ws, err.code === 'EADDRINUSE' ? 'inuse' : 'error'))
  probe.listen(port, '0.0.0.0', () => probe.close(() => report(ws, 'portfree')))
}

async function runTest(ws, msg) {
  if (msg.listen === true) return testListen(ws, msg)
  const problem = checkTarget(msg)
  if (problem) return reply(ws, { type: 'status', state: 'error', error: problem })
  try {
    closeSock(await connectSocket(msg.protocol, msg.host, Number(msg.port)))
    report(ws, 'connected')
  } catch (err) {
    console.error(`test failed: ${err.code || 'unknown'}`)
    report(ws, stateFor(err))
  }
}

async function handle(ws, raw) {
  let msg
  try {
    msg = JSON.parse(raw.toString())
  } catch {
    msg = null
  }
  if (!msg || typeof msg !== 'object') return reply(ws, { type: 'ack', ok: false, error: 'Message is not JSON.' })
  if (msg.type === 'start') return startLink(ws, msg)
  if (msg.type === 'data') return msg.binary === true ? writeBinary(ws, msg) : writeLine(ws, msg.payload)
  if (msg.type === 'stop') {
    closeLink()
    return report(ws, 'stopped')
  }
  if (msg.type === 'test') return runTest(ws, msg)
  reply(ws, { type: 'ack', ok: false, error: 'Unknown message type.' })
}

wss.on('connection', (ws) => {
  if (active && active.readyState === WebSocket.OPEN) {
    ws.close(1013, 'Another dashboard session is open.')
    return
  }
  closeLink()
  active = ws
  ws.on('message', (raw) => handle(ws, raw))
  ws.on('close', () => {
    if (active !== ws) return
    active = null
    closeLink()
    console.log(`${new Date().toISOString()} dashboard disconnected`)
  })
})

server.on('listening', () => console.log(`Bridge listening on ws://${HOST}:${PORT}`))
server.listen(PORT, HOST)
process.on('SIGINT', () => {
  closeLink()
  process.exit(0)
})
