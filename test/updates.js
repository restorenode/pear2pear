const assert = require('node:assert/strict')
const canApplyPearUpdate = require('../electron/updates')

const base = { updates: true, packaged: true }

assert.equal(canApplyPearUpdate({ ...base, platform: 'darwin' }), true)
assert.equal(canApplyPearUpdate({ ...base, platform: 'darwin', mas: true }), false)
assert.equal(canApplyPearUpdate({ ...base, platform: 'win32', windowsStore: true }), true)
assert.equal(canApplyPearUpdate({ ...base, platform: 'win32' }), false)
assert.equal(
  canApplyPearUpdate({ ...base, platform: 'linux', appImage: '/app/Pear2Pear.AppImage' }),
  true
)
assert.equal(
  canApplyPearUpdate({
    ...base,
    platform: 'linux',
    appImage: '/app/Pear2Pear.AppImage',
    snap: true
  }),
  false
)
assert.equal(
  canApplyPearUpdate({
    ...base,
    platform: 'linux',
    appImage: '/app/Pear2Pear.AppImage',
    flatpak: true
  }),
  false
)
assert.equal(canApplyPearUpdate({ ...base, platform: 'linux', snap: true }), false)
assert.equal(canApplyPearUpdate({ ...base, platform: 'linux', flatpak: true }), false)
assert.equal(canApplyPearUpdate({ ...base, platform: 'linux' }), false)
assert.equal(
  canApplyPearUpdate({ ...base, platform: 'linux', appImage: 'yes', updates: false }),
  false
)
assert.equal(
  canApplyPearUpdate({ ...base, platform: 'linux', appImage: 'yes', packaged: false }),
  false
)

console.log('PASS Pear OTA availability by installation type')
