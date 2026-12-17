import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSettings, saveSettings } from '../../bridge/settingsStore.js'
import { findSavedPort, PORT_CHOOSE_AGAIN_TEXT, portUsbKey, restorePlan, savedPortPatch } from './savedPort.js'

// A fake Web Serial port that reports the given USB ids, the same way the browser does.
const usbPort = (usbVendorId, usbProductId) => ({
  getInfo: () => (usbVendorId == null ? {} : { usbVendorId, usbProductId }),
})

const DEVICE = usbPort(0x1a86, 0x7523)
const OTHER = usbPort(0x10c4, 0xea60)

let dir
let file

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gps-port-'))
  file = join(dir, 'settings', 'dashboard-settings.json')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('saved COM port', () => {
  it('builds the USB key as vendor:product in lowercase hex', () => {
    expect(portUsbKey(DEVICE)).toBe('1a86:7523')
    expect(portUsbKey(usbPort(0x00ab, 0x0cd))).toBe('00ab:00cd')
    expect(portUsbKey(usbPort(0x1a86, null))).toBe('1a86')
    expect(portUsbKey(usbPort(null, null))).toBe('')
  })

  it('saves the place in the list and the USB key of the chosen port', () => {
    expect(savedPortPatch([OTHER, DEVICE], DEVICE)).toEqual({ portIndex: 1, portUsb: '1a86:7523' })
  })

  it('saves nothing for a port that is not in the list', () => {
    expect(savedPortPatch([OTHER], DEVICE)).toBeNull()
  })

  it('restores the saved port when the device still reports it in the same place', () => {
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    expect(findSavedPort([OTHER, DEVICE], saved)).toBe(1)
    expect(restorePlan([OTHER, DEVICE], saved)).toEqual({ action: 'select', index: 1 })
  })

  it('does not select a saved port that is missing from the list and asks for the port again', () => {
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    // The device is unplugged: only one other port is left.
    expect(restorePlan([OTHER], saved)).toEqual({ action: 'choose-again', text: PORT_CHOOSE_AGAIN_TEXT })
    // The list is empty.
    expect(restorePlan([], saved)).toEqual({ action: 'choose-again', text: PORT_CHOOSE_AGAIN_TEXT })
  })

  it('asks for the port again after a replug gives the device another number', () => {
    // Saved as port 1. After the replug the device is listed first, so the port at place 1 is another device.
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    expect(restorePlan([DEVICE, OTHER], saved).action).toBe('choose-again')
    // The device comes back at the same place but a different USB id: still not the same port.
    expect(restorePlan([OTHER, usbPort(0x2341, 0x0043)], saved).action).toBe('choose-again')
  })

  it('does nothing on start when no port was saved', () => {
    expect(restorePlan([OTHER, DEVICE], undefined)).toEqual({ action: 'none' })
    expect(restorePlan([OTHER, DEVICE], {})).toEqual({ action: 'none' })
  })

  it('does not select anything from incomplete saved values', () => {
    expect(findSavedPort([DEVICE], { portIndex: 0 })).toBe(-1)
    expect(findSavedPort([DEVICE], { portUsb: '1a86:7523' })).toBe(-1)
    expect(restorePlan([DEVICE], { portIndex: 0 })).toEqual({ action: 'choose-again', text: PORT_CHOOSE_AGAIN_TEXT })
  })

  it('a saved port is restored from the settings file after a restart', () => {
    const patch = savedPortPatch([OTHER, DEVICE], DEVICE)
    saveSettings(file, { baudRate: 115200, host: '10.0.0.5', ...patch })
    const saved = loadSettings(file)
    expect(saved).toMatchObject({ baudRate: 115200, host: '10.0.0.5', portIndex: 1, portUsb: '1a86:7523' })
    expect(restorePlan([OTHER, DEVICE], saved)).toEqual({ action: 'select', index: 1 })
  })

  it('a broken settings file gives no saved port, so the page starts from its defaults', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mkdirSync(join(dir, 'settings'), { recursive: true })
    writeFileSync(file, '{"portIndex": 1, "portUsb": ')
    const saved = loadSettings(file)
    expect(saved).toEqual({})
    expect(restorePlan([OTHER, DEVICE], saved)).toEqual({ action: 'none' })
  })
})
