// Asks the worker to apply a downloaded update and settles on its answer: applied,
// failed (`pear:updateFailed <reason>`), the worker going away, or no answer in time.
// Without the last three the renderer's "Applying update…" would never end.
//
// Applying swaps the app bundle in place (macOS, AppImage) or installs the MSIX
// package (Windows), which can take a while for a large package, hence the margin.
const APPLY_TIMEOUT = 5 * 60 * 1000

module.exports = function requestApply(pipe, { timeout = APPLY_TIMEOUT } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      done(
        new Error('The update didn’t finish in time. Quit and reopen Pear2Pear, then try again.')
      )
    }, timeout)

    function done(err) {
      clearTimeout(timer)
      pipe.removeListener('data', onData)
      pipe.removeListener('close', onClose)
      if (err) reject(err)
      else resolve()
    }
    function onData(data) {
      const message = data.toString()
      if (message === 'pear:updateApplied') done()
      else if (message.startsWith('pear:updateFailed')) {
        done(new Error(message.slice('pear:updateFailed'.length).trim() || 'Update failed'))
      }
    }
    function onClose() {
      done(new Error('The sharing service stopped'))
    }

    pipe.on('data', onData)
    pipe.on('close', onClose)
    pipe.write('pear:applyUpdate')
  })
}

module.exports.APPLY_TIMEOUT = APPLY_TIMEOUT
