# PS5 Klog Viewer

A small desktop tool (Rust + Tauri 2) that connects to a PS5 klog stream over TCP, shows it live and saves it to a `.log` file.

![Screenshot](docs/screenshot.png)

## Features

- Connect to any host/port (default port `3232`); last values are remembered
- Append the raw stream to a `.log` file of your choice, or leave it empty for view-only
- Live output window with autoscroll (scroll up to pause, back to the bottom to resume)
- Optional coloring: errors, warnings, success and debug lines, plus hex values, `[tags]` and `"strings"`
- Display filter, line wrap toggle, clear

It replaces this PowerShell one-liner:

```powershell
$c = New-Object Net.Sockets.TcpClient('192.168.1.33', 3232)
$r = New-Object IO.StreamReader($c.GetStream())
while (($l = $r.ReadLine()) -ne $null) { $l; Add-Content -Path logs\klog.log -Value $l }
```

## Download

Grab the installer (`*_x64-setup.exe`) or the portable `.exe` from the [Releases](../../releases) page. Windows 10/11 (uses the built-in WebView2 runtime).

## Build from source

Requires Rust (stable) and the Tauri CLI (`cargo install tauri-cli --version "^2"`, or use `npx @tauri-apps/cli@^2`).

```sh
cd src-tauri
cargo tauri dev     # run in development
cargo tauri build   # build the installer into src-tauri/target/release/bundle/
```

The frontend is plain HTML/CSS/JS in `src/`; there is no npm build step.

## Releasing

Push a version tag; GitHub Actions builds Windows binaries and publishes a release. The tag sets the app version.

```sh
git tag 0.1.0
git push origin 0.1.0
```

Tags with a suffix (e.g. `0.2.0-beta.1`) are published as pre-releases.

## License

[MIT](LICENSE)
