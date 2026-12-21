# Code signing policy

**Status: the installer is not signed yet. Code signing is planned.** Spoolpop intends to use free code signing provided by [SignPath.io](https://about.signpath.io) with a certificate by [SignPath Foundation](https://signpath.org) and will apply again once the project is better known. Until then, verify downloads with the SHA-256 checksum on the [Releases page](https://github.com/Nexus-GLT/spoolpop/releases).

The rules below apply as soon as signing is in place.

## What will be signed

Only the Windows installer of Spoolpop (`Spoolpop_<version>_x64-setup.exe`) published on the [Releases page](https://github.com/Nexus-GLT/spoolpop/releases). It is built by GitHub Actions directly from the source code in this repository. No other files and no third-party programs are signed with this certificate.

## Team roles

| Role | Members |
|---|---|
| Committers and reviewers | [Nexus-GLT](https://github.com/Nexus-GLT) |
| Approvers | [Nexus-GLT](https://github.com/Nexus-GLT) |

Every release is reviewed and approved manually by the approver before signing.

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. See [PRIVACY.md](PRIVACY.md) / [DATENSCHUTZ.md](DATENSCHUTZ.md).
