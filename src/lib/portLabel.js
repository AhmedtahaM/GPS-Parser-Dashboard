// Web Serial does not expose COM names (such as COM8), so ports are
// labelled from their USB IDs. The COM number is in Windows Device Manager.
const hex4 = (n) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`

// Vendor names for common USB-serial makers, so the list can say "u-blox" instead of only a number.
// The browser gives the numbers only. Unknown vendors keep the plain VID and PID label.
const VENDOR_NAMES = {
  0x1546: 'u-blox',
  0x0403: 'FTDI',
  0x10c4: 'Silicon Labs',
  0x067b: 'Prolific',
}

const vendorPrefix = (id) => (VENDOR_NAMES[id] ? `${VENDOR_NAMES[id]} ` : '')

export function describePort(port) {
  const info = typeof port?.getInfo === 'function' ? port.getInfo() : {}
  if (info.usbVendorId != null && info.usbProductId != null) {
    return `${vendorPrefix(info.usbVendorId)}USB device VID ${hex4(info.usbVendorId)} PID ${hex4(info.usbProductId)}`
  }
  if (info.usbVendorId != null) return `${vendorPrefix(info.usbVendorId)}USB device VID ${hex4(info.usbVendorId)}`
  return 'Serial device (no USB IDs)'
}

export function portLabel(port, index) {
  return `Port ${index + 1} - ${describePort(port)}`
}
