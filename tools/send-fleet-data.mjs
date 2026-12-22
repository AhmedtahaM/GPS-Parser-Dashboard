// Sends a Camco Parser table export to the fleet server.
//
// Usage:
//   TMT_FLEET_SERVER_URL=https://server.example/path node tools/send-fleet-data.mjs export.txt
//   node tools/send-fleet-data.mjs export.txt --dry-run     (checks the file, sends nothing)
//
// Optional: TMT_FLEET_API_KEY is sent as a Bearer token. It is never printed.

import { readFileSync } from 'node:fs'
import { buildFleetBody, parseFleetTable, readFleetConfig, sendFleetBody } from '../src/lib/fleetExport.js'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const file = args.find((arg) => !arg.startsWith('--'))

function fail(message) {
  console.error(message)
  process.exit(1)
}

if (!file) fail('Give the export file path, for example: node tools/send-fleet-data.mjs export.txt')

let text
try {
  text = readFileSync(file, 'utf8')
} catch {
  fail('Could not read the export file. Check the path.')
}

let parsed
try {
  parsed = parseFleetTable(text)
} catch (err) {
  fail(err.message)
}

const { rows, skipped } = parsed
console.log(`Rows ready to send: ${rows.length}. Skipped: ${skipped.length}.`)
for (const item of skipped.slice(0, 20)) console.log(`  line ${item.line}: ${item.reason}`)
if (skipped.length > 20) console.log(`  ...and ${skipped.length - 20} more.`)
if (rows.length === 0) fail('No valid rows to send.')

if (dryRun) {
  console.log('Dry run: nothing was sent.')
  process.exit(0)
}

let config
try {
  config = readFleetConfig(process.env)
} catch (err) {
  fail(err.message)
}

try {
  const result = await sendFleetBody({
    url: config.url,
    apiKey: config.apiKey,
    body: buildFleetBody(rows),
  })
  console.log(`Sent ${rows.length} rows. The server replied HTTP ${result.status}.`)
} catch (err) {
  fail(err.message)
}
