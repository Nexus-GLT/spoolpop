<p align="center">
  <img src="assets/logo/spoolpop-logo.svg" alt="Spoolpop" width="420">
</p>

<p align="center">
  <b>Paint, repair & split for Bambu multicolor</b><br>
  Fix broken models, split and paint them, no 3D skills needed.
</p>

<p align="center">
  <b>English</b> · <a href="README.de.md">Deutsch</a>
</p>

---

> **Hobby project, no warranty.** Spoolpop is a private spare-time project. It is built with care but comes without any warranty. Always check your models in the slicer before printing. No liability is accepted for failed prints, wasted filament or damage to printers (see [License](LICENSE)).

> **Beta:** Spoolpop is at version 0.9.22. Expect some rough edges. Feedback is very welcome!

## What is Spoolpop?

Spoolpop is a free Windows app for anyone printing in multiple colors on a Bambu Lab printer. Open a model (for example from MakerWorld or a 3D scan), repair broken areas, paint it in your filament colors, split it into printable parts and save it as a 3MF for Bambu Studio.

Everything runs on your computer. Spoolpop needs no account, no internet connection and no AI.

<!-- Add a screenshot or short GIF here -->
<!-- <p align="center"><img src="assets/screenshot.png" width="800" alt="Spoolpop screenshot"></p> -->

## Features

- **Open:** 3MF and STL (e.g. from MakerWorld), by drag and drop or "Open with" in Explorer.
- **Import scans:** GLB, glTF, OBJ or a ZIP from a phone scanner app. Scan colors are mapped to your filaments, crumbs and holes are cleaned up, the base is flattened.
- **Model check:** finds holes, spikes, crumbs, thin walls and floating parts on opening and offers a fix.
- **Repair:** paint over a broken area and Spoolpop shows up to 4 suggestions with preview images.
- **Paint:** brush, fill, outline an area, rings and stripes with the full Bambu color palette; smooth jagged color edges or retrace one edge with two clicks.
- **Shape:** push, pull, bend, clone stamp; add cubes, cylinders, text and more.
- **Split:** split along a color area (with pins and holes to plug parts together), cut along a plane or at the thinnest point.
- **Pre-print check:** plate, loose pieces, holes, walls, overhangs, color changes.
- **Print:** saves a Bambu Studio project (3MF) for 15 Bambu Lab printers and opens it in Bambu Studio; an optional step reduces the number of color changes first. Your original file is never overwritten.
- **Beginner friendly:** six clear tasks (open, repair, paint, shape, split, print), a guided tour with a mascot on first start, "Show me" on every tool.
- **Bug report** as a ZIP file at the press of a button (stays on your computer).

**Good to know:** Spoolpop is not a slicer; you need [Bambu Studio](https://bambulab.com/en/download/studio) to print. **The app is currently available in German only** and for Windows only.

## Download and install

1. Go to [Releases](https://github.com/Nexus-GLT/spoolpop/releases).
2. Download `Spoolpop_0.9.22_x64-setup.exe` (about 7 MB).
3. Run it. Spoolpop installs for your user account only; no administrator rights needed.

**Requirements:** Windows 10 or 11 (64-bit). Spoolpop uses Microsoft Edge WebView2, which ships with Windows 11; on Windows 10 the installer downloads it if needed.

**Verify the download:** every file on the release page has a SHA-256 checksum. Compare it in PowerShell:

```powershell
Get-FileHash .\Spoolpop_0.9.22_x64-setup.exe -Algorithm SHA256
```

**Download warnings:** as long as the installer is not signed yet, Chrome may flag it and Windows SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**. Only download Spoolpop from this GitHub page.

### Uninstall

Windows Settings → **Apps** → **Installed apps** → **Spoolpop** → **⋯** → **Uninstall**. Tick "delete app data" to remove settings as well. The folder `Documents\Spoolpop` with your projects is kept; delete it by hand if you like.

## Privacy

Spoolpop makes no internet connections at all: no update check, no analytics, no sign-in. Your models stay on your computer. See the [privacy policy](PRIVACY.md).

## Feedback and bug reports

- **With a GitHub account:** [open an issue](https://github.com/Nexus-GLT/spoolpop/issues/new/choose).
- **Without a GitHub account:** e-mail c@ht66.de. Ideally attach a bug report (in Spoolpop: **Fehler melden** button, creates a ZIP in `Documents\Spoolpop\Fehlerberichte`).

Please include your Spoolpop version (shown in "About Spoolpop"), your printer and, if possible, the model file.

## Build from source

Spoolpop is built with [Tauri 2](https://tauri.app) (Rust core, TypeScript UI with three.js).

```bash
cd app
# Requirements: Rust (stable), Node.js (LTS), Tauri prerequisites for Windows
npm install
npm run tauri dev      # try it out
npm run tauri build    # build the installer
```

Tests: `cargo test -p farb-kern` (core) and `npm test` (UI). Both run automatically on every build.

## Code signing policy

Windows installers are built by GitHub Actions directly from this repository. The installer is **not signed yet**; code signing is planned (free signing for open-source projects via SignPath Foundation, to be requested again once the project is better known). Until then, please check the SHA-256 checksum on the Releases page.
Details and roles: [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).

## License

Spoolpop is released under the [MIT License](LICENSE). Third-party components and their licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The logo font is Nunito (SIL Open Font License).

## Trademarks

Spoolpop is an independent project and is not affiliated with Bambu Lab. Bambu Lab, AMS, Bambu Studio and MakerWorld are trademarks of their respective owners.

---

A hobby project by [Nexus-GLT](https://github.com/Nexus-GLT), built for fun with the help of Claude Code.
