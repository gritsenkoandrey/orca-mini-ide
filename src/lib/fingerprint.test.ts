import { assert, test } from 'orca/testing'
import { fingerprint, normalizeText, sameFingerprint } from './fingerprint'

test('line endings and a BOM do not change the fingerprint', () => {
  const lf = fingerprint('class A\n{\n}\n')
  assert.ok(sameFingerprint(lf, fingerprint('class A\r\n{\r\n}\r\n')))
  assert.ok(sameFingerprint(lf, fingerprint('\uFEFFclass A\r\n{\n}\r\n')))
  assert.equal(normalizeText('a\rb'), 'a\nb')
})

test('different text gives a different fingerprint', () => {
  assert.ok(!sameFingerprint(fingerprint('void Stop() {}'), fingerprint('void Stop() { }')))
  assert.equal(fingerprint('').length, 0)
  assert.match(fingerprint('Привет').hash, /^[0-9a-f]{8}$/)
})
