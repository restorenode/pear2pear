// Runs test/progress.js and test/readiness.js against other Hypercore versions, each in
// a clean install, before changing the pin in package.json#overrides.
//
// lib/progress.js reads Hypercore's internal bitfield and lib/readiness.js a peer's
// remote bitfield (see agent_docs/architecture.md), which no semver range protects. Run this before every Hypercore upgrade:
//
//   npm run test:hypercore -- 11.40.4 11.42.3
//
// Needs network access (npm install) and `bare` on PATH.

const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const pkg = require(ROOT + '/package.json')
const versions = process.argv.slice(2)
if (versions.length === 0) versions.push(pkg.overrides.hypercore)

const TESTS = ['test/progress.js', 'test/readiness.js']
const FILES = [
  'lib/channel.js',
  'lib/feed.js',
  'lib/progress.js',
  'lib/readiness.js',
  'lib/report-log.js',
  ...TESTS
]
const DEPENDENCIES = [
  'bare-path',
  'bare-storage',
  'corestore',
  'hypercore-crypto',
  'hyperdht',
  'hyperdrive',
  'hyperswarm'
]

const results = []
for (const version of versions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pear2pear-hypercore-' + version + '-'))
  try {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        private: true,
        dependencies: Object.fromEntries(
          DEPENDENCIES.map((name) => [name, pkg.dependencies[name] || pkg.devDependencies[name]])
        ),
        overrides: { hypercore: version }
      })
    )
    fs.mkdirSync(path.join(dir, 'lib'))
    fs.mkdirSync(path.join(dir, 'test'))
    for (const file of FILES) fs.copyFileSync(path.join(ROOT, file), path.join(dir, file))
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir })
    const installed = require(path.join(dir, 'node_modules/hypercore/package.json')).version
    let ok = installed === version
    for (const test of TESTS) {
      const output = execFileSync('bare', [test], { cwd: dir, encoding: 'utf8' })
      ok = ok && output.includes('PASS')
    }
    results.push({ version, ok, detail: ok ? 'PASS' : 'installed ' + installed })
  } catch (err) {
    const detail = String(err.stdout || err.stderr || err.message)
      .trim()
      .split('\n')
      .pop()
    results.push({ version, ok: false, detail })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const last = results[results.length - 1]
  console.log((last.ok ? 'ok   ' : 'FAIL ') + 'hypercore ' + version + ' — ' + last.detail)
}

process.exit(results.every((r) => r.ok) ? 0 : 1)
