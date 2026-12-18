// Builds the command-line tool as its own npm package, without publishing it.
//
//   npm run pack:cli            → out/cli/<name>-<version>.tgz
//   npm run pack:cli -- --test  → also installs it into a temporary prefix and runs the
//                                 CLI end-to-end test (test/cli.js) against that install
//
// The package holds bin/pear2pear.js, lib/ and docs/cli.md (as its README), and only
// the dependencies they require, at the versions this repository is tested with.
// Hypercore is pinned exactly (lib/progress.js and lib/readiness.js read its
// internals; see test/hypercore-compat.js), as a direct dependency, because npm
// ignores `overrides` in an installed package.
//
// The package is Apache-2.0: bin/ and lib/ are Pear2Pear's own code, with no template
// code in them. It stays marked private until the maintainer approves publishing.

const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, 'out', 'cli')
const STAGE = path.join(OUT, 'package')
const NAME = '@restorenode/pear2pear' // `pear2pear` is taken on npm

const root = require('../package.json')

// Every package the CLI and lib/ require (checked below against the sources).
const RUNTIME = [
  'bare-fs',
  'bare-path',
  'bare-storage',
  'corestore',
  'graceful-goodbye',
  'hypercore-crypto',
  'hyperdrive',
  'hyperswarm',
  'paparam'
]

const files = ['bin/pear2pear.js', ...fs.readdirSync(path.join(ROOT, 'lib')).map((f) => 'lib/' + f)]
checkRequires(files)

fs.rmSync(OUT, { recursive: true, force: true })
for (const file of files) {
  fs.mkdirSync(path.dirname(path.join(STAGE, file)), { recursive: true })
  fs.copyFileSync(path.join(ROOT, file), path.join(STAGE, file))
}
fs.chmodSync(path.join(STAGE, 'bin/pear2pear.js'), 0o755)
fs.copyFileSync(path.join(ROOT, 'docs/cli.md'), path.join(STAGE, 'README.md'))
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(STAGE, 'LICENSE'))
fs.writeFileSync(
  path.join(STAGE, 'NOTICE'),
  'Pear2Pear command-line tool\nCopyright 2026 Manuel Alessandro Collazo\n\n' +
    'Licensed under the Apache License, Version 2.0 (see LICENSE).\n'
)

const dependencies = {}
for (const name of RUNTIME) dependencies[name] = root.dependencies[name]
dependencies.hypercore = root.overrides.hypercore

const pkg = {
  name: NAME,
  version: root.version,
  description: 'Pear2Pear on the command line: publish and subscribe to peer-to-peer channels',
  private: true, // remove once publishing is approved
  license: 'Apache-2.0',
  bin: { pear2pear: 'bin/pear2pear.js' },
  files: ['bin/', 'lib/', 'NOTICE'],
  keywords: ['pear', 'bare', 'hypercore', 'hyperdrive', 'p2p'],
  dependencies
}
if (root.repository) pkg.repository = root.repository
fs.writeFileSync(path.join(STAGE, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')

const tarball = execFileSync('npm', ['pack', '--silent', '--pack-destination', OUT], {
  cwd: STAGE,
  encoding: 'utf8'
}).trim()
console.log('packed ' + path.relative(ROOT, path.join(OUT, tarball)))

if (process.argv.includes('--test')) testInstall(path.join(OUT, tarball))

function checkRequires(files) {
  const required = new Set()
  for (const file of files) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
    for (const [, name] of source.matchAll(/require\('([^'.][^']*)'\)/g)) required.add(name)
  }
  const missing = [...required].filter((name) => !RUNTIME.includes(name))
  const unused = RUNTIME.filter((name) => !required.has(name))
  if (missing.length || unused.length) {
    throw new Error(
      'update RUNTIME: missing ' + missing.join(', ') + '; unused ' + unused.join(', ')
    )
  }
}

// Installs the tarball the way a user would (global install, its own prefix), checks
// that a single Hypercore at the pinned version was installed, then runs the CLI test.
function testInstall(tarball) {
  const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'pear2pear-cli-install-'))
  try {
    execFileSync(
      'npm',
      ['install', '--global', '--prefix', prefix, '--no-audit', '--no-fund', tarball],
      {
        stdio: 'inherit'
      }
    )
    const bin = path.join(prefix, process.platform === 'win32' ? 'pear2pear.cmd' : 'bin/pear2pear')
    const installed = path.join(
      prefix,
      process.platform === 'win32' ? '' : 'lib',
      'node_modules',
      ...NAME.split('/')
    )
    const versions = new Set()
    for (const dir of findPackages(path.join(installed, 'node_modules'), 'hypercore')) {
      versions.add(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'))).version)
    }
    const pinned = root.overrides.hypercore
    if (versions.size !== 1 || !versions.has(pinned)) {
      throw new Error('expected only hypercore ' + pinned + ', found ' + [...versions].join(', '))
    }
    console.log('installed ' + bin + ' (hypercore ' + pinned + ')')
    execFileSync('node', [path.join(ROOT, 'test/cli.js')], {
      stdio: 'inherit',
      env: { ...process.env, PEAR2PEAR_CLI: bin }
    })
  } finally {
    fs.rmSync(prefix, { recursive: true, force: true })
  }
}

function findPackages(dir, name, found = []) {
  if (!fs.existsSync(dir)) return found
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (entry === name) found.push(full)
    if (entry.startsWith('@')) findPackages(full, name, found)
    const nested = path.join(full, 'node_modules')
    if (fs.existsSync(nested)) findPackages(nested, name, found)
  }
  return found
}
