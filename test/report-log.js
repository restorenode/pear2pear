const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Corestore = require('corestore')
const ReportLog = require('../lib/report-log')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pear2pear-report-log-'))
const channel = 'a'.repeat(64)
const id = 'b'.repeat(64)

async function main() {
  let store = new Corestore(dir)
  let log = new ReportLog(store.get({ name: 'reports', valueEncoding: 'json' }))
  await log.open()

  const at = Date.now()
  const report = {
    at,
    name: 'Dana',
    sync: 'syncing',
    version: 1,
    files: { local: 0, total: 1 },
    blocks: { local: 1, total: 10 }
  }
  await log.store(channel, id, report, true)
  await log.store(channel, id, { ...report, blocks: { local: 5, total: 10 } }, true)
  await log.flush()
  assert.equal(
    log.length,
    2,
    'changed block progress is stored even when the file count is unchanged'
  )

  await log.close()
  await store.close()
  store = new Corestore(dir)
  log = new ReportLog(store.get({ name: 'reports', valueEncoding: 'json' }))
  await log.open()
  assert.equal(log.of(channel).get(id).blocks.local, 5, 'the latest progress survives a restart')
  await log.close()
  await store.close()
  console.log('PASS readiness block progress is persisted')
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }))
