import { assert, test } from 'orca/testing'
import { fingerprint } from './fingerprint'
import { findByFingerprint, sizeFits, type LocateDeps } from './locate'

function memoryDeps(files: Record<string, string>, reads: string[] = []): LocateDeps {
  return {
    size: async (f) => (f in files ? Buffer.byteLength(files[f]) : null),
    read: async (f) => {
      reads.push(f)
      return files[f] ?? null
    }
  }
}

test('finds the file with the same text, CRLF on disk included', async () => {
  const files = { '/p/A.cs': 'class A {}\n', '/p/B.cs': 'class B\r\n{\r\n}\r\n', '/p/C.cs': 'class C {}' }
  const found = await findByFingerprint(fingerprint('class B\n{\n}\n'), Object.keys(files), memoryDeps(files))
  assert.equal(found, '/p/B.cs')
})

test('earlier files win; files of an impossible size are never read', async () => {
  const reads: string[] = []
  const files = { '/a.cs': 'same', '/tiny.cs': 'x', '/b.cs': 'same' }
  const found = await findByFingerprint(fingerprint('same'), ['/tiny.cs', '/a.cs', '/b.cs'], memoryDeps(files, reads), { concurrency: 1 })
  assert.equal(found, '/a.cs')
  assert.deepEqual(reads, ['/a.cs'])
})

test('no match and missing files give null', async () => {
  assert.equal(await findByFingerprint(fingerprint('nope'), ['/gone.cs'], memoryDeps({})), null)
  assert.ok(sizeFits(12, 6) && !sizeFits(5, 6) && !sizeFits(28, 6))
})
