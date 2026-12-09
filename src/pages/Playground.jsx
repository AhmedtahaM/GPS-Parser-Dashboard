import { useMemo, useState } from 'react'
import { Button, Card, Field, Notice, PageHeader } from '../components/ui.jsx'
import { formatCoordinate, parseNmea } from '../lib/nmea.js'

const SAMPLE_GGA = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47'

// Reads one GGA sentence and returns either data or a plain message.
function explain(text) {
  const parsed = parseNmea(text)
  if (!parsed.ok) {
    if (parsed.type && parsed.type !== 'GGA') {
      return { error: `This is a ${parsed.type} sentence. This page reads GGA sentences only.` }
    }
    return { error: parsed.error, expected: parsed.expected, given: parsed.given }
  }
  if (parsed.type !== 'GGA') {
    return { error: `This is a ${parsed.type} sentence. This page reads GGA sentences only.` }
  }
  return { data: parsed.data }
}

export default function Playground() {
  const [text, setText] = useState('')
  const result = useMemo(() => (text.trim() ? explain(text) : null), [text])

  return (
    <>
      <PageHeader
        title="Parser Playground"
        description="Paste one GGA sentence. Results update as you type. The checksum is checked before the values are shown."
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="NMEA sentence" subtitle="Paste a line from your receiver. A test line can be loaded to try the parser.">
          <label htmlFor="nmea-input" className="sr-only">
            NMEA sentence
          </label>
          <textarea
            id="nmea-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            spellCheck={false}
            placeholder="$GPGGA,..."
            className="w-full rounded-md border border-slate-300 bg-white p-3 font-mono text-sm text-slate-800 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-200"
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setText(SAMPLE_GGA)}>
              Load test line
            </Button>
            <Button onClick={() => setText('')} disabled={!text}>
              Clear
            </Button>
          </div>
        </Card>

        <Card title="Result" subtitle="Values are shown in decimal degrees for position.">
          {!result && (
            <p className="text-sm text-slate-500">Paste a GGA sentence above, or load the test line.</p>
          )}

          {result?.error && (
            <div className="space-y-3">
              <Notice type="error">{result.error}</Notice>
              {result.expected && (
                <p className="text-sm text-slate-600">
                  Checksum in the sentence: <span className="font-mono">{result.given}</span>. Calculated:{' '}
                  <span className="font-mono">{result.expected}</span>.
                </p>
              )}
            </div>
          )}

          {result?.data && (
            <>
              {result.data.latitude === null && (
                <div className="mb-3">
                  <Notice type="warning">This sentence has no position. The fields are empty, so there is no fix.</Notice>
                </div>
              )}
              <dl>
                <Field
                  label="Latitude"
                  value={formatCoordinate(result.data.latitude, 'N', 'S')}
                  mono
                />
                <Field
                  label="Longitude"
                  value={formatCoordinate(result.data.longitude, 'E', 'W')}
                  mono
                />
                <Field label="Time (UTC)" value={result.data.time} mono />
                <Field
                  label="Fix quality"
                  value={
                    result.data.fixQuality === null
                      ? null
                      : `${result.data.fixQuality} - ${result.data.fixLabel ?? 'Unknown'}`
                  }
                />
                <Field label="Satellites" value={result.data.satellites} />
                <Field label="HDOP" value={result.data.hdop?.toFixed(1)} />
                <Field
                  label="Altitude"
                  value={result.data.altitude === null ? null : `${result.data.altitude} m`}
                />
              </dl>
            </>
          )}
        </Card>
      </div>
    </>
  )
}
