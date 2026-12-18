// Only installations whose app bundle can be replaced in place offer Pear OTA.
// Store-managed packages update through their stores instead.
module.exports = function canApplyPearUpdate({
  updates,
  packaged,
  platform,
  windowsStore,
  mas,
  appImage,
  snap,
  flatpak
}) {
  if (!updates || !packaged) return false
  if (platform === 'win32') return Boolean(windowsStore)
  if (platform === 'darwin') return !mas
  if (platform === 'linux') return Boolean(appImage) && !snap && !flatpak
  return false
}
