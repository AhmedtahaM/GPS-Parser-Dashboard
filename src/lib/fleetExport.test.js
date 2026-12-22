import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import {
  buildFleetBody,
  parseFleetTable,
  readFleetConfig,
  sendFleetBody,
} from './fleetExport.js'

const here = dirname(fileURLToPath(import.meta.url))
const HEADER = ['ID', 'YT ID', 'Timestamp', 'Longitude', 'Latitude', 'Bearing', 'Pos X', 'Pos Y', 'Speed'].join('\t')

// Made-up test rows in the same layout as the grid.
const GOOD_ROW_1 = ['1001', '14', '12/10/2026 2:35:09 PM', '29.864620', '31.180890', '35.4861', '0', '0', ''].join('\t')
const GOOD_ROW_2 = ['1002', '4', '12/10/2026 2:35:08 PM', '29.872730', '31.184390', '315.3979', '0', '0', '42'].join('\t')

describe('parseFleetTable', () => {
  it('reads a tab-separated grid copy and turns numbers into numbers', () => {
    const { rows, skipped } = parseFleetTable([HEADER, GOOD_ROW_1, GOOD_ROW_2].join('\n'))
    expect(skipped).toEqual([])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({
      id: '1001',
      yt_id: '14',
      timestamp: '12/10/2026 2:35:09 PM',
      longitude: 29.86462,
      latitude: 31.18089,
      bearing: 35.4861,
      pos_x: 0,
      pos_y: 0,
      speed: null,
    })
    expect(rows[1].speed).toBe(42)
  })

  it('reads comma-separated text with the same headers', () => {
    const csv = [
      'ID,YT ID,Timestamp,Longitude,Latitude,Bearing,Pos X,Pos Y,Speed',
      '1001,14,12/10/2026 2:35:09 PM,29.864620,31.180890,35.4861,0,0,',
    ].join('\r\n')
    const { rows } = parseFleetTable(csv)
    expect(rows).toHaveLength(1)
    expect(rows[0].latitude).toBe(31.18089)
  })

  it('stops with a plain message when a required column is missing', () => {
    expect(() => parseFleetTable('ID\tTimestamp\n1001\t12/10/2026')).toThrow(/missing: longitude, latitude/)
  })

  it('stops on an empty file', () => {
    expect(() => parseFleetTable('   \n  ')).toThrow(/empty/)
  })

  it('skips bad rows and says which line and why', () => {
    const badLat = '1003\t4\t12/10/2026 2:35:10 PM\t29.8\t95.0\t0\t0\t0\t0'
    const noId = '\t4\t12/10/2026 2:35:10 PM\t29.8\t31.1\t0\t0\t0\t0'
    const noTime = '1004\t4\t\t29.8\t31.1\t0\t0\t0\t0'
    const text = [HEADER, GOOD_ROW_1, badLat, noId, noTime].join('\n')
    const { rows, skipped } = parseFleetTable(text)
    expect(rows.map((r) => r.id)).toEqual(['1001'])
    expect(skipped).toEqual([
      { line: 3, reason: 'latitude is not valid' },
      { line: 4, reason: 'missing ID' },
      { line: 5, reason: 'missing timestamp' },
    ])
  })
})

describe('buildFleetBody', () => {
  it('builds one JSON body with the source, count and rows', () => {
    const { rows } = parseFleetTable([HEADER, GOOD_ROW_1].join('\n'))
    const body = JSON.parse(buildFleetBody(rows, new Date('2026-12-16T09:00:00Z')))
    expect(body.source).toBe('camco-parser')
    expect(body.sent_at).toBe('2026-12-16T09:00:00.000Z')
    expect(body.count).toBe(1)
    expect(body.rows[0].timestamp).toBe('12/10/2026 2:35:09 PM')
  })
})

describe('readFleetConfig', () => {
  it('needs the server address', () => {
    expect(() => readFleetConfig({})).toThrow(/TMT_FLEET_SERVER_URL/)
  })

  it('rejects a value that is not http or https', () => {
    expect(() => readFleetConfig({ TMT_FLEET_SERVER_URL: 'ftp://example.test/x' })).toThrow(/http/)
    expect(() => readFleetConfig({ TMT_FLEET_SERVER_URL: 'not a url' })).toThrow(/not a valid/)
  })

  it('reads the address and an optional key from the environment', () => {
    const cfg = readFleetConfig({ TMT_FLEET_SERVER_URL: ' https://example.test/fleet ', TMT_FLEET_API_KEY: ' k ' })
    expect(cfg).toEqual({ url: 'https://example.test/fleet', apiKey: 'k' })
    expect(readFleetConfig({ TMT_FLEET_SERVER_URL: 'http://example.test/' }).apiKey).toBeNull()
  })
})

describe('sendFleetBody', () => {
  it('reports a refused status without the key or the reply text', async () => {
    const fetchImpl = async () => ({ ok: false, status: 401, text: async () => 'secret detail' })
    const err = await sendFleetBody({ url: 'http://example.test', apiKey: 'abc123', body: '{}', fetchImpl }).catch((e) => e)
    expect(err.message).toBe('The server refused the data (HTTP 401).')
    expect(err.message).not.toContain('abc123')
  })

  it('gives a plain message when the server cannot be reached', async () => {
    const fetchImpl = async () => {
      throw new TypeError('fetch failed')
    }
    await expect(sendFleetBody({ url: 'http://example.test', apiKey: null, body: '{}', fetchImpl })).rejects.toThrow(
      'Could not reach the server. Check the address and the network.',
    )
  })

  it('gives a plain message on timeout', async () => {
    const fetchImpl = async () => {
      const e = new Error('timed out')
      e.name = 'TimeoutError'
      throw e
    }
    await expect(sendFleetBody({ url: 'http://example.test', apiKey: null, body: '{}', fetchImpl })).rejects.toThrow(
      'did not answer in time',
    )
  })
})

describe('tools/send-fleet-data.mjs', () => {
  const script = join(here, '..', '..', 'tools', 'send-fleet-data.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'fleet-export-test-'))
  const run = promisify(execFile)

  it('sends the file to the configured address as JSON with the key as a Bearer token', async () => {
    const received = []
    const server = createServer((req, res) => {
      let data = ''
      req.on('data', (chunk) => (data += chunk))
      req.on('end', () => {
        received.push({ method: req.method, type: req.headers['content-type'], auth: req.headers.authorization, data })
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.end('ok')
      })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address()
      const file = join(dir, 'export3.txt')
      writeFileSync(file, [HEADER, GOOD_ROW_1].join('\n'))
      // A clean environment, so no proxy setting from the shell changes the local request.
      const { stdout } = await run(process.execPath, [script, file], {
        env: { PATH: process.env.PATH, TMT_FLEET_SERVER_URL: `http://127.0.0.1:${port}/fleet`, TMT_FLEET_API_KEY: 'test-key' },
        encoding: 'utf8',
      })
      expect(stdout).toContain('Sent 1 rows. The server replied HTTP 200.')
      expect(stdout).not.toContain('test-key')
      expect(received).toHaveLength(1)
      expect(received[0].method).toBe('POST')
      expect(received[0].type).toBe('application/json')
      expect(received[0].auth).toBe('Bearer test-key')
      expect(JSON.parse(received[0].data).rows[0].id).toBe('1001')
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it('dry run checks the file and sends nothing', () => {
    const file = join(dir, 'export.txt')
    writeFileSync(file, [HEADER, GOOD_ROW_1, GOOD_ROW_2].join('\n'))
    const out = execFileSync(process.execPath, [script, file, '--dry-run'], {
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    })
    expect(out).toContain('Rows ready to send: 2. Skipped: 0.')
    expect(out).toContain('Dry run: nothing was sent.')
  })

  it('asks for the server address when it is not set', () => {
    const file = join(dir, 'export2.txt')
    writeFileSync(file, [HEADER, GOOD_ROW_1].join('\n'))
    let message = ''
    try {
      execFileSync(process.execPath, [script, file], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: 'pipe' })
    } catch (err) {
      message = err.stderr
    }
    expect(message).toContain('TMT_FLEET_SERVER_URL')
  })
})
