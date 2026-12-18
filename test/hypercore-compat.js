// Runs test/progress.js against other Hypercore versions, each in a clean install, to
// check lib/progress.js before changing the pin in package.json#overrides.
//
// lib/progress.js reads Hypercore's internal bitfield (see agent_docs/architecture.md),
// which no semver range protects. Run this before every Hypercore upgrade:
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

const results = []
for (const version of versions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pear2pear-hypercore-' + version + '-'))
  try {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        private: true,
        dependencies: {
          corestore: pkg.dependencies.corestore,
          'bare-path': pkg.dependencies['bare-path'],
          'bare-storage': pkg.dependencies['bare-storage']
        },
        overrides: { hypercore: version }
      })
    )
    fs.mkdirSync(path.join(dir, 'lib'))
    fs.mkdirSync(path.join(dir, 'test'))
    fs.copyFileSync(path.join(ROOT, 'lib/progress.js'), path.join(dir, 'lib/progress.js'))
    fs.copyFileSync(path.join(ROOT, 'test/progress.js'), path.join(dir, 'test/progress.js'))
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir })
    const installed = require(path.join(dir, 'node_modules/hypercore/package.json')).version
    const output = execFileSync('bare', ['test/progress.js'], { cwd: dir, encoding: 'utf8' })
    const ok = installed === version && output.includes('PASS')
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
