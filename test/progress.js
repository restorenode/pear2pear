// Checks lib/progress.js against real Hypercore replication, with exact partial states:
// a writer appends blocks, a reader replicates in memory and fetches only the blocks
// the test picks, so every expected count is known in advance.
//
// Run: npm test (Bare)

const Corestore = require('corestore')
const path = require('bare-path')
const storage = require('bare-storage')
const Progress = require('../lib/progress')

const ROOT = path.join(storage.ephemeral(), 'pear2pear-progress', String(Date.now()))
const timer = setTimeout(() => fail('timed out'), 30_000)
const BLOCK = 1000 // bytes per block in this test

main().catch((err) => fail(err.stack || err.message))

async function main() {
  // lib/progress.js reads Hypercore internals, so the version is pinned
  // (package.json#overrides) and checked here; see npm run test:hypercore.
  const pinned = require('../package.json').overrides.hypercore
  const installed = require('hypercore/package.json').version
  assert(installed === pinned, 'hypercore ' + installed + ' is the pinned version')

  const writerStore = new Corestore(path.join(ROOT, 'writer'))
  const readerStore = new Corestore(path.join(ROOT, 'reader'))
  const writer = writerStore.get({ name: 'blobs' })
  await writer.ready()
  const reader = readerStore.get(writer.key)
  await reader.ready()

  // Two "files": blocks 0..99 (the last block short) and 100..299.
  const blocks = []
  for (let i = 0; i < 300; i++) blocks.push(Buffer.alloc(i === 99 ? 400 : BLOCK, i % 251))
  await writer.append(blocks)
  const fileA = { blockOffset: 0, blockLength: 100, byteLength: 99 * BLOCK + 400 }
  const fileB = { blockOffset: 100, blockLength: 200, byteLength: 200 * BLOCK }

  const a = writerStore.replicate(true)
  const b = readerStore.replicate(false)
  a.pipe(b).pipe(a)
  await reader.update({ wait: true })

  const progress = new Progress()
  progress.attach(reader)
  assert(
    reader.state.isDefault() && typeof reader.core.bitfield.countSet === 'function',
    'Hypercore still offers the fast bitfield count'
  )

  let measured = await progress.measure([fileA, fileB])
  assert(measured(fileA).blocks === 0 && measured(fileA).bytes === 0, 'nothing local at first')
  assert(progress.rate() === 0, 'no speed before anything arrives')

  // 40 scattered blocks of file A, then the first 50 of file B.
  const picked = []
  for (let i = 0; i < 100; i += 5) picked.push(i, i + 2)
  for (const i of picked) await reader.get(i)
  await reader.download({ start: 100, end: 150 }).done()

  measured = await progress.measure([fileA, fileB])
  const partA = measured(fileA)
  assert(partA.blocks === 40 && !partA.local, 'scattered blocks are counted exactly (40 of 100)')
  assert(
    partA.bytes === Math.floor((fileA.byteLength * 40) / 100),
    'bytes follow the stored blocks'
  )
  assert(partA.estimated === true, 'bytes of a partly stored file are flagged as an estimate')
  assert(measured(fileB).blocks === 50, 'a downloaded run is counted exactly (50 of 200)')
  assert(progress.rate() > 0, 'speed comes from blocks that arrived')

  const counted = await Progress.countLocal(reader, 0, 300)
  const split = await Progress.countByHas(reader, 0, 300)
  assert(counted === 90 && split === 90, 'bitfield count and has() count agree (90)')
  for (const [start, end] of [
    [3, 97],
    [0, 1],
    [1, 2],
    [95, 160],
    [149, 151]
  ]) {
    const x = await Progress.countLocal(reader, start, end)
    const y = await Progress.countByHas(reader, start, end)
    if (x !== y) throw new Error(`counts differ on [${start}, ${end}): ${x} vs ${y}`)
  }
  assert(true, 'both count paths agree on sub-ranges')

  await reader.download({ start: 0, end: 300 }).done()
  measured = await progress.measure([fileA, fileB])
  assert(
    measured(fileA).local && measured(fileA).bytes === fileA.byteLength,
    'a complete file reports its exact size'
  )
  assert(measured(fileB).local && measured(fileB).bytes === fileB.byteLength, 'file B complete')
  assert(!measured(fileA).estimated && !measured(fileB).estimated, 'complete files are exact')

  progress.detach()
  clearTimeout(timer)
  a.destroy()
  b.destroy()
  await writerStore.close()
  await readerStore.close()
  console.log('PASS')
}

function assert(ok, what) {
  if (!ok) throw new Error('assertion failed: ' + what)
  console.log('  ok - ' + what)
}

function fail(reason) {
  console.error('FAIL: ' + reason)
  Bare.exit(1)
}
