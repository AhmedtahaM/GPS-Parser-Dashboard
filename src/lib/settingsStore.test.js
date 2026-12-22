import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanSettings, loadSettings, saveSettings } from '../../bridge/settingsStore.js'

let dir
let file

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gps-settings-'))
  file = join(dir, 'settings', 'dashboard-settings.json')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const SAVED = {
  baudRate: 115200,
  dataBits: 7,
  parity: 'even',
  stopBits: 2,
  bridgeUrl: 'ws://127.0.0.1:8787',
  host: '10.0.0.5',
  port: '5000',
  protocol: 'UDP',
  format: 'nmea',
  intervalSec: '5',
}

describe('saved settings file', () => {
  it('gives no saved settings on a first run with no file', () => {
    expect(loadSettings(file)).toEqual({})
  })

  it('round trip: saved values come back the same after a restart', () => {
    saveSettings(file, SAVED)
    expect(loadSettings(file)).toEqual(SAVED)
  })

  it('merges a later save into the earlier one', () => {
    saveSettings(file, { baudRate: 4800, host: '10.0.0.5' })
    saveSettings(file, { port: '6000' })
    expect(loadSettings(file)).toEqual({ baudRate: 4800, host: '10.0.0.5', port: '6000' })
  })

  it('writes plain JSON with only the known keys, never a password or token', () => {
    saveSettings(file, { baudRate: 9600, password: 'not-for-file', token: 'not-for-file' })
    const text = readFileSync(file, 'utf8')
    expect(JSON.parse(text)).toEqual({ baudRate: 9600 })
    expect(text).not.toMatch(/password|token|not-for-file/)
  })

  it('leaves out values that are not allowed', () => {
    expect(cleanSettings({ baudRate: 'fast', parity: 'maybe', port: '99999999', protocol: 'HTTP', host: 42 })).toEqual({})
    expect(cleanSettings({ baudRate: 115200, bridgeUrl: 'http://127.0.0.1:8787' })).toEqual({ baudRate: 115200 })
  })

  it('does not crash on a broken file and starts from defaults', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mkdirSync(join(dir, 'settings'), { recursive: true })
    writeFileSync(file, '{"baudRate": 115')
    expect(loadSettings(file)).toEqual({})
    expect(warn).toHaveBeenCalled()
    expect(() => saveSettings(file, { baudRate: 19200 })).not.toThrow()
    expect(loadSettings(file)).toEqual({ baudRate: 19200 })
  })

  it('keeps the chosen COM port place and USB id, and drops bad port values', () => {
    saveSettings(file, { portIndex: 2, portUsb: '1a86:7523' })
    expect(loadSettings(file)).toEqual({ portIndex: 2, portUsb: '1a86:7523' })
    expect(cleanSettings({ portIndex: -1, portUsb: '1a86:75' })).toEqual({})
    expect(cleanSettings({ portIndex: '2', portUsb: 'COM8' })).toEqual({})
    expect(cleanSettings({ portIndex: 1000, portUsb: '' })).toEqual({ portUsb: '' })
  })

  it('ignores a file whose content is not an object', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mkdirSync(join(dir, 'settings'), { recursive: true })
    writeFileSync(file, '[1, 2, 3]')
    expect(loadSettings(file)).toEqual({})
    writeFileSync(file, '42')
    expect(loadSettings(file)).toEqual({})
  })
})

describe('T51 settings keys', () => {
  it('keeps a valid Device ID, T51 constants and the line ending choice', () => {
    expect(cleanSettings({ format: 't51', deviceId: '30657646', t51TimeField: '090004', t51Flag: 'EE', t51Newline: false })).toEqual({
      format: 't51',
      deviceId: '30657646',
      t51TimeField: '090004',
      t51Flag: 'EE',
      t51Newline: false,
    })
  })

  it('drops a Device ID with letters or more than 16 digits', () => {
    expect(cleanSettings({ deviceId: '12a4' })).toEqual({})
    expect(cleanSettings({ deviceId: '12345678901234567' })).toEqual({})
  })

  it('drops a T51 time field that is not 6 digits, and a flag that is not short capitals', () => {
    expect(cleanSettings({ t51TimeField: '0900' })).toEqual({})
    expect(cleanSettings({ t51Flag: 'ee!' })).toEqual({})
  })
})
