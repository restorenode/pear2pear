# Changelog

## Unreleased

- Removed the inherited automatic npm publishing workflow.
- Fixed completion of synchronized empty channels in the backend and Bare CLI.
- Limited Pear OTA availability to packaged macOS apps outside MAS, Windows MSIX
  and Linux AppImage; Snap and Flatpak use store updates.
- Updated release, platform-evidence, access and privacy documentation.
- Licensed Pear2Pear's own code under Apache-2.0, with a NOTICE crediting the
  Holepunch templates; the hello-pear-electron template's own terms are unresolved.
- Set the production identity: three signing keys, quorum 2, and the production
  link as the app's update link.
- Apply update now gives up with a message after 5 minutes without an answer, and
  retrying after a failed or unfinished apply no longer relaunches the old version.

No production release has been deployed yet.
