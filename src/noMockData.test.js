import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))

function listSources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listSources(full)
    return /\.(jsx?|tsx?)$/.test(name) ? [full] : []
  })
}

describe('live views use no fake data', () => {
  it('removed the sample fleet file', () => {
    expect(existsSync(join(here, 'data', 'sampleFleet.js'))).toBe(false)
  })

  it('no source file imports the sample fleet or its constant', () => {
    const offenders = listSources(here)
      .filter((file) => !file.endsWith('noMockData.test.js'))
      .filter((file) => /sampleFleet|SAMPLE_FLEET/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})
