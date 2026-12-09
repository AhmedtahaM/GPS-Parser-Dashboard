// Local bridge.
import net from 'node:net'
import dgram from 'node:dgram'
import { WebSocket, WebSocketServer } from 'ws'

const HOST = process.env.HOST || '127.0.0.1'
const PORT = Number(process.env.PORT || 8787)
const LOCAL_HOSTS = ['127.0.0.1', 'localhost']
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean)
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/
const TIMEOUT_MS = 5000
const MAX_PAYLOAD = 8192
const UNREACHABLE = ['EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN']
const TEXT = {
  connected: 'Connected.',
  refused: 'Connection refused by the server.',
  unreachable: 'Server unreachable.',
  error: 'Connection error.',
  stopped: 'Stopped.',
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

const wss = new WebSocketServer({
  host: HOST,
  port: PORT,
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
  closeSock(old.sock)
}

async function startLink(ws, msg) {
  const problem = checkTarget(msg)
  if (problem) return reply(ws, { type: 'status', state: 'error', error: problem })
  closeLink()
  try {
    const current = { sock: await connectSocket(msg.protocol, msg.host, Number(msg.port)), err: null }
    link = current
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

function writeLine(ws, payload) {
  if (!link) return reply(ws, { type: 'ack', ok: false, error: 'Not forwarding. Start first.' })
  if (typeof payload !== 'string' || payload.length > MAX_PAYLOAD) {
    return reply(ws, { type: 'ack', ok: false, error: 'Payload is not valid text.' })
  }
  const done = (err) => {
    if (err) console.error(`send failed: ${err.code || 'unknown'}`)
    reply(ws, err ? { type: 'ack', ok: false, error: 'Could not send to the server.' } : { type: 'ack', ok: true })
  }
  if (isUdp(link.sock)) link.sock.send(`${payload}\n`, done)
  else link.sock.write(`${payload}\n`, done)
}

async function runTest(ws, msg) {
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
  if (msg.type === 'data') return writeLine(ws, msg.payload)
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

wss.on('listening', () => console.log(`Bridge listening on ws://${HOST}:${PORT}`))
process.on('SIGINT', () => {
  closeLink()
  wss.close(() => process.exit(0))
})
