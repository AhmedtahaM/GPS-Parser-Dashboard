// Remembers the COM port the member picked. Web Serial gives no stable port name, so a saved port is
// matched by its place in the port list and by its USB id. If either one no longer matches (for example
// after a replug gave the device another place), the port is not guessed: the member is asked to choose it again.

export const PORT_CHOOSE_AGAIN_TEXT = 'The saved COM port was not found. Choose the port again.'

const hex4 = (n) => n.toString(16).toLowerCase().padStart(4, '0')

// "vendor:product" in hex, "vendor" alone when only the vendor is known, or "" for a port with no USB ids.
export function portUsbKey(port) {
  const info = typeof port?.getInfo === 'function' ? port.getInfo() : {}
  if (info.usbVendorId == null) return ''
  if (info.usbProductId == null) return hex4(info.usbVendorId)
  return `${hex4(info.usbVendorId)}:${hex4(info.usbProductId)}`
}

// The values to save for the chosen port, or null when the port is not in the list.
export function savedPortPatch(ports, port) {
  const index = ports.indexOf(port)
  if (index < 0) return null
  return { portIndex: index, portUsb: portUsbKey(port) }
}

// The list index of the saved port, or -1 when it is not in the list or the saved values are incomplete.
export function findSavedPort(ports, saved) {
  if (!saved || !Number.isInteger(saved.portIndex) || typeof saved.portUsb !== 'string') return -1
  const port = ports[saved.portIndex]
  if (!port) return -1
  return portUsbKey(port) === saved.portUsb ? saved.portIndex : -1
}

// What to do when the page starts. It only selects a port or asks for one again. It never connects.
export function restorePlan(ports, saved) {
  if (saved?.portIndex === undefined && saved?.portUsb === undefined) return { action: 'none' }
  const index = findSavedPort(ports, saved)
  if (index >= 0) return { action: 'select', index }
  return { action: 'choose-again', text: PORT_CHOOSE_AGAIN_TEXT }
}
