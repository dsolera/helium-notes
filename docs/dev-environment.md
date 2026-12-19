# Development environment

How the Markling development environment is set up. Steps are recorded as they are done, so the environment can be rebuilt from this file.

## Overview

- **Windows 11 Pro (the interface):** only Claude Desktop is installed, used in its Code tab with SSH sessions to the Pi, and its browser pane opens the dev server. No code, tools or commands run on Windows.
- **Raspberry Pi 4 (the development host):** headless, Raspberry Pi OS Lite 64-bit. Everything runs there: the clone of the repository, GitHub access, Docker, the dev server, typecheck, tests, image builds and copies to the NAS, and Claude Code itself, which Claude Desktop installs and drives over SSH (see [step 9](#9-raspberry-pi-4-headless-development-host)).
- **Dev VM (earlier setup, kept as an alternative):** Ubuntu 26.04 LTS (desktop) in VirtualBox, with Claude Desktop for Linux inside it. Steps 1 to 8 describe it; they apply to the Pi too where step 9 says so.
- **Network:** the Pi is on the home network with a fixed address; a phone on the same Wi-Fi opens the dev server. The VM has two adapters. NAT carries internet traffic (bridging over Wi-Fi was too slow for downloads), and a bridged adapter puts the VM on the home network so a phone on the same Wi-Fi can open the dev server. The dev environment is never exposed to the internet.
- **Staging:** HTTPS features (PWA, service worker, offline) are tested on a staging container on the NAS.

```
Windows: Claude Desktop ── SSH session ──▶ Raspberry Pi 4: Claude Code, git, Docker
         browser pane ───────┐                  │
                             ▼                  ├── docker compose ──▶ http://<pi-ip>:3000 ◀── phone on home Wi-Fi
                  http://<pi-ip>:3000           └── scripts/copy-image.sh ──▶ image ──▶ NAS staging (HTTPS)
```

## 1. Virtual machine

Hyper-V was tried first but works poorly with Ubuntu 26.04 LTS, so VirtualBox is used instead.

- Create the VM in VirtualBox with Ubuntu 26.04 LTS.
- Size it for a desktop session plus containers: at least 2 vCPU (4 is better), 8 GB RAM, 40 GB disk, and 128 MB video memory (*Settings → Display*).
- Set up two network adapters in *Settings → Network*:
  - **Adapter 1: NAT**, for internet access. Bridging over Wi-Fi made downloads very slow.
  - **Adapter 2: Bridged Adapter**, on the host's active network card (Wi-Fi or Ethernet), so devices on the home network reach the VM.
  - On both adapters, *Advanced → Adapter Type: Paravirtualized Network (virtio-net)*, which is faster than the emulated Intel cards. Change it with the VM shut down.
- Check that internet traffic uses the NAT adapter: in `ip route`, the `default via 10.0.2.2` route must have a lower `metric` than any default route through the bridged adapter. If it doesn't, open the bridged connection in Ubuntu's network settings and, under *IPv4* (and *IPv6*), turn on *Use this connection only for resources on its network*.
- Give the bridged adapter a fixed address (a DHCP reservation in the router is easiest), so the dev URL and the SSH connection don't change. That address is the `<vm-ip>` used below; find it with `ip -br addr` (the interface that is not `10.0.2.x`).

- Turn off the Windows hypervisor, so VirtualBox uses the CPU's virtualization directly instead of running on top of Hyper-V (a green turtle icon in the VM's status bar means it is running on top of Hyper-V):
  1. In *Windows Features*, uncheck *Hyper-V*, *Virtual Machine Platform* and *Windows Hypervisor Platform*.
  2. In an administrator PowerShell: `bcdedit /set hypervisorlaunchtype off`
  3. Reboot, then check that the VM's status bar shows a blue "V" instead of the turtle.

  This also disables WSL 2, Docker Desktop, Windows Sandbox and *Memory integrity* (Core isolation). To undo it, re-enable the features and run `bcdedit /set hypervisorlaunchtype auto`.

## 2. Base packages

- git and tmux:
  ```bash
  sudo apt update
  sudo apt install -y git tmux
  ```
- SSH server:
  ```bash
  sudo apt install -y openssh-server
  ```

## 3. Docker

Docker Engine is installed from Docker's official apt repository, so it is upgraded with the rest of the system (`sudo apt update && sudo apt upgrade`). See Docker's [Install Docker Engine on Ubuntu](https://docs.docker.com/engine/install/ubuntu/) page for the current steps.

- Add Docker's apt repository:
  ```bash
  sudo apt update
  sudo apt install -y ca-certificates curl
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
  Types: deb
  URIs: https://download.docker.com/linux/ubuntu
  Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
  Components: stable
  Signed-By: /etc/apt/keyrings/docker.asc
  EOF
  sudo apt update
  ```
- Install Docker Engine, Buildx and the Compose plugin:
  ```bash
  sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  ```

If `sudo apt update` reports that the Docker repository has no release for this Ubuntu version, Docker doesn't support it yet. Remove `/etc/apt/sources.list.d/docker.sources` and use Ubuntu's own packages instead, which are also upgraded with apt but are usually a little older:
```bash
sudo apt install -y docker.io docker-compose-v2 docker-buildx
```
- Allow the user to run Docker without `sudo`, then log out and back in:
  ```bash
  sudo usermod -aG docker $USER
  ```
- Check:
  ```bash
  docker run --rm hello-world
  docker compose version
  ```

## 4. SSH access from Windows (optional)

Not needed for daily work, which happens inside the VM. Useful for copying files or running commands from Windows. Windows includes an SSH client, so nothing needs installing there.

- Create a key on Windows (PowerShell), if there isn't one already:
  ```powershell
  ssh-keygen -t ed25519
  ```
- Copy the public key to the VM:
  ```powershell
  type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh <user>@<vm-ip> "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
  ```
- Check that `ssh <user>@<vm-ip>` logs in without a password.

## 5. Claude Desktop

Claude Desktop for Linux (beta) includes Claude Code in its Code tab, so the CLI and Node are not needed. See Anthropic's [Claude Desktop on Linux](https://code.claude.com/docs/en/desktop-linux) page for the current steps.

- Add Anthropic's apt repository and install the app:
  ```bash
  sudo curl -fsSLo /usr/share/keyrings/claude-desktop-archive-keyring.asc https://downloads.claude.ai/claude-desktop/key.asc
  echo "deb [signed-by=/usr/share/keyrings/claude-desktop-archive-keyring.asc] https://downloads.claude.ai/claude-desktop/apt/stable stable main" | sudo tee /etc/apt/sources.list.d/claude-desktop.list
  sudo apt update && sudo apt install claude-desktop
  ```
- Launch Claude from the applications menu (or `claude-desktop`) and sign in.
- Open the **Code** tab and start a session on the repository folder.

The app doesn't update itself on Linux: updates arrive with `sudo apt update && sudo apt upgrade`.

## 6. Repository

The clone lives at `~/code/markling-notes`, on the VM's own disk. Never put it in a VirtualBox shared folder: file-change notifications (needed for hot reload), permissions and speed all break there.

GitHub access uses an SSH key that belongs to this VM only, so it needs no extra tools and can be revoked on its own.

- Create the VM's SSH key:
  ```bash
  ssh-keygen -t ed25519 -C "markling-dev-vm"
  cat ~/.ssh/id_ed25519.pub
  ```
- Add the public key on GitHub: *Settings → SSH and GPG keys → New SSH key*, title "markling-dev-vm".
- Check the connection (accept GitHub's host key on first use):
  ```bash
  ssh -T git@github.com
  ```
- Set the commit identity:
  ```bash
  git config --global user.name "<name>"
  git config --global user.email "<email>"
  ```
- Clone the repository:
  ```bash
  mkdir -p ~/code && cd ~/code
  git clone git@github.com:dsolera/markling-notes.git
  ```

## 7. First run

- Start the dev server: `docker compose up`. The first run creates `bun.lock`; commit it so image builds are reproducible.
- Open `http://<vm-ip>:3000` from a computer and from the phone. The page should show "Server status: ok (version dev)".
- Build the image: `scripts/build-image.sh`.
- Run the image once locally:
  ```bash
  docker run --rm -p 3001:3000 -v "$PWD/data:/data" -e PUID=$(id -u) -e PGID=$(id -g) markling:latest
  ```
  and open `http://<vm-ip>:3001`. The same with Compose:
  ```bash
  MARKLING_HOST_PORT=3001 PUID=$(id -u) PGID=$(id -g) docker compose -f compose.image.yaml up
  ```

Both setups (Compose and plain `docker run`) are kept working for the dev server and for the image; the plain-Docker dev command is in the [README](../README.md#development).

## 8. Copying images to the NAS (Synology)

`scripts/copy-image.sh` builds the image and streams it over SSH to a host as `markling-<version>.tar.gz`, with the symlink `markling-latest.tar.gz` pointing at the newest (see the [README](../README.md#build-the-image)); loading and running it there is done by hand. Here the host is the NAS. The script asks for the user name and, unless an SSH key is accepted, the password, both once at the start. Set up once:

- On the NAS, in *Control Panel → Terminal & SNMP*, turn on *Enable SSH service* (the NAS uses a port other than 22). The SSH user must be in the *administrators* group.
- Tell the script where to copy, in `.env.copy` at the top of the repository (not committed), with the NAS port after the address:
  ```bash
  printf 'COPY_HOST=<nas-ip>:<port>\nCOPY_DIR=/volume1/docker/markling/images\n' > .env.copy
  ```
- Copy an image: `scripts/copy-image.sh`. The first connection asks to confirm the NAS's host key. Then on the NAS: `sudo docker load -i /volume1/docker/markling/images/markling-latest.tar.gz` (on DSM, docker needs `sudo`).
- Optional, to skip the password: turn on *User Home* in *Control Panel → User & Group → Advanced*, then copy the VM's key with `ssh-copy-id -p <port> <user>@<nas-ip>`. DSM ignores keys when the home folder is writable by others; if SSH still asks for the password, run `chmod 755 ~ && chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys` on the NAS.

## 9. Raspberry Pi 4 (headless development host)

A Raspberry Pi 4 with no desktop, driven from Claude Desktop on Windows. It runs everything the VM did: the dev server, typecheck, tests and the amd64 image build. The image builds without emulation: the Dockerfile's build stage runs on the Pi's own platform (arm64) and `bun build --target` cross-compiles the amd64 executable, and the amd64 runtime stage runs no commands. `scripts/build-image.sh --platform arm64` (and the same for `scripts/copy-image.sh`) builds an ARM image instead, on the Pi or on the VM. Expect builds and typecheck to be slower than on the VM.

- Hardware: a Pi 4 with 4 GB of RAM at least (8 GB is better), and a USB SSD for the system or at least for `~/code` and Docker's data; an SD card is slow for `bun install` and builds and wears out.
- Flash **Raspberry Pi OS Lite (64-bit)** with Raspberry Pi Imager; in its settings, set the host name, the user, Wi-Fi if needed, and turn on SSH with a public key. 64-bit is required: the `oven/bun` image has no 32-bit ARM build.
- Give the Pi a fixed address (a DHCP reservation in the router); it is the `<pi-ip>` below, used like `<vm-ip>`.
- Update, and install git and tmux (SSH is already on):
  ```bash
  sudo apt update && sudo apt full-upgrade -y
  sudo apt install -y git tmux
  ```
- Docker: as in [step 3](#3-docker), but with Docker's **Debian** repository (Raspberry Pi OS 64-bit is Debian): in the commands there, replace `linux/ubuntu` with `linux/debian` in both URLs, and use `VERSION_CODENAME` for the suite:
  ```bash
  sudo apt install -y ca-certificates curl
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
  Types: deb
  URIs: https://download.docker.com/linux/debian
  Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
  Components: stable
  Signed-By: /etc/apt/keyrings/docker.asc
  EOF
  sudo apt update
  sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo usermod -aG docker $USER
  ```
  Then log out and back in, and check with `docker run --rm hello-world`.
- Repository: as in [step 6](#6-repository), with a key of its own (`ssh-keygen -t ed25519 -C "markling-dev-pi"`, added on GitHub as "markling-dev-pi").
- Check: `docker compose up` and open `http://<pi-ip>:3000`; `scripts/build-image.sh` builds `markling:<version>` for linux/amd64, and `scripts/copy-image.sh` copies it to the NAS as from the VM (put `.env.copy` on the Pi too).

### Claude Desktop on Windows, Claude Code on the Pi

Claude Desktop on Windows is only the interface: in its Code tab, an SSH session runs Claude Code on the Pi, so every file read and edit, shell command, git operation and Docker build happens there, in the repository on the Pi. Desktop installs Claude Code on the Pi by itself, under `~/.claude/remote/`, and keeps it up to date; there is nothing to install on the Pi for it. See Anthropic's [Claude Desktop](https://code.claude.com/docs/en/desktop#ssh-sessions) page for the current steps.

- Install Claude Desktop on Windows from claude.ai and sign in. The Pi uses this sign-in: no separate login there.
- An SSH key on Windows that the Pi accepts (the one given to Raspberry Pi Imager, or one copied as in [step 4](#4-ssh-access-from-windows-optional)), and a host for the Pi in `%USERPROFILE%\.ssh\config`, so the app and a terminal use the same name:
  ```
  Host markling-pi
    HostName <pi-ip>
    User <pi-user>
  ```
  Check from PowerShell: `ssh markling-pi "uname -m"` prints `aarch64` without asking for a password.
- What the Pi needs for it, all there by default on Raspberry Pi OS: an SSH server with SFTP, a home folder that can run programs (not mounted `noexec`), and about 1 GB free in it.
- In the Code tab, open the environment selector under the prompt box → **New environment** → **SSH** → **Add SSH connection…**: SSH host `markling-pi`, the rest empty. Then choose the folder `~/code/markling-notes` on the Pi and **Create environment**. The first connection installs Claude Code on the Pi; later sessions pick this environment from the selector. Always start sessions on it: a **Local** session would run on Windows, which has no clone and no tools.
- Permission rules live on the Pi, in `~/.claude/settings.json` (skills and memory are on the Pi too). To be asked less for the project's usual commands, create it there (pushing still asks):
  ```bash
  mkdir -p ~/.claude
  cat > ~/.claude/settings.json <<'EOF'
  {
    "permissions": {
      "allow": [
        "Bash(docker compose run --rm markling bun run typecheck)",
        "Bash(docker compose run --rm markling bun run test *)",
        "Bash(docker compose run --rm markling bun run test)",
        "Bash(docker compose run --rm markling bun outdated)",
        "Bash(docker compose run --rm markling bun audit)",
        "Bash(docker compose ps *)",
        "Bash(docker compose logs *)",
        "Bash(git status *)",
        "Bash(git diff *)",
        "Bash(git log *)",
        "Bash(git show *)",
        "Bash(scripts/build-image.sh *)"
      ],
      "ask": [
        "Bash(git push *)"
      ]
    }
  }
  EOF
  ```
- Bring Claude's memory for this project from the VM, so the sessions on the Pi know the same preferences (pushing, parallel chats). It lives under `~/.claude/projects/`, in a folder named after the repository's path. Start one session on the Pi first, then on the VM:
  ```bash
  scp -r ~/.claude/projects/-home-dario-code-markling-notes/memory <pi-user>@<pi-ip>:.claude/projects/-home-<pi-user>-code-markling-notes/
  ```
- Dev server and browser: the server runs on the Pi, started by Claude or in a terminal tab of the session (`docker compose up -d`, logs with `docker compose logs -f`); the browser pane, on Windows, opens `http://<pi-ip>:3000` like the phone does. In an SSH session the app cannot start a preview server from `.claude/launch.json`: open the address instead.
- Headless browser for Claude (the browser pane on Windows is out of its reach): the Playwright image, `mcr.microsoft.com/playwright:v1.65.1-noble` (3.6 GB, arm64), with the `playwright` npm package of the same version installed by `npm i` inside it into a scratch folder. It runs against a throwaway Markling (`oven/bun:1.5` running `bun src/server/index.ts`, the repository mounted read-only, a copy of `samples/` as its `/data`) on a Docker network of their own; the setup code comes from that container's log, and the password is set with `POST /api/auth/setup`. Address it by the container's IP, not its name: Bun's dev server answers other host names with "Blocked: Host header does not match the dev server". Phones are emulated with Playwright's devices (`Pixel 7`); synthetic keys can outrun the editor's suggestions, so scripts pause briefly between keys. Remove the container and network afterwards; the image stays for next time.
- A task keeps running on the Pi when Windows sleeps or the app is closed, but the sign-in is only renewed while the app is connected, so a long task can stop some time after disconnecting.
- Without the app (from a phone, say), a plain `ssh markling-pi` with tmux still works for the dev server and git; the Claude Code CLI could be installed for that too (`curl -fsSL https://claude.ai/install.sh | bash`), but it is not part of this setup.

## Log

| Date | Step |
|---|---|
| 2026-11-25 | Chose VirtualBox over Hyper-V; created the Ubuntu 26.04 LTS VM |
| 2026-11-25 | Installed git and tmux |
| 2026-11-25 | Installed openssh-server |
| 2026-11-25 | Set the VM network to a bridged adapter |
| 2026-11-25 | VirtualBox showed the green turtle (running on top of Hyper-V); started turning off Hyper-V on the Windows host |
| 2026-11-25 | Decided to work entirely inside the VM with Claude Desktop for Linux, instead of driving the VM from Windows over SSH |
| 2026-11-25 | Downloads over the bridged Wi-Fi adapter were very slow; switched to two adapters (NAT for internet, bridged for the home network) |
| 2026-11-25 | Set both network adapters to virtio-net |
| 2026-11-25 | Installed Docker Engine and the Compose plugin; both work, without `sudo` |
| 2026-11-25 | Checked routing: the NAT default route has the lower metric, so internet traffic uses NAT; no change needed |
| 2026-11-25 | Installed Claude Desktop for Linux and signed in |
| 2026-11-25 | Created the VM's SSH key and added it to GitHub; `ssh -T git@github.com` authenticates |
| 2026-11-25 | Set the global git identity and cloned the repository to `~/code/markling-notes` |
| 2026-11-25 | First `docker compose up`: dependencies installed (Bun 1.3.14), server answers on port 3000; committed `bun.lock` |
| 2026-11-25 | Opened the dev server from a computer and from the phone: "Server status: ok (version dev)" |
| 2026-11-25 | Fixed a missing space in the `build` script, then built the image with `scripts/build-image.sh` (248 MB) |
| 2026-11-25 | Ran the image once on port 3001: healthy, runs as UID/GID 1000, page shows the build version |
| 2026-11-25 | Compose and plain `docker run` are now both supported for the dev server and the image: added `compose.image.yaml` and the plain-Docker dev command; all four tested. Added `init: true` to `compose.yaml`, so the dev container stops at once instead of after 10 s |
| 2026-11-25 | All application data now lives in one `/data` volume in development too (`./data` mounted at `/data`); checked that the image runs healthy with a read-only root filesystem, so it writes nothing outside `/data` |
| 2026-11-25 | Updated to Bun 1.4 (1.4.5) in `compose.yaml`, the Dockerfile and README; dependencies to their latest majors (markdown-it 15, TypeScript 7) |
| 2026-11-26 | Dependencies checked (npm packages, Bun image, Debian base image); next check no earlier than 2026-11-27 |
| 2026-11-27 | Dependencies checked: patch updates (@codemirror/view 6.44.2, hono 4.13.23, @types/node 26.6.11); Bun 1.4.5 and Debian trixie-slim are current; next check no earlier than 2026-11-28 |
| 2026-11-27 | Added `@codemirror/autocomplete` 6.20.4 as a direct dependency (tag suggestions); it was already installed through `@codemirror/lang-markdown` |
| 2026-11-26 | Dev containers follow the VM's time zone: Bun reads only `TZ`, not `/etc/localtime`, so `TZ=Europe/Rome` (from `/etc/timezone`) is in `.env` (not committed), which Compose reads; the plain `docker run` dev command reads `/etc/timezone` itself |
| 2026-11-30 | Dependencies checked: patch updates (@codemirror/lang-markdown 6.5.3, @lezer/markdown 1.8.3; the lockfile now shares one undici-types 8.9.0, as @types/node pins it); Bun 1.4.5 and Debian trixie-slim are current; next check no earlier than 2026-12-01 |
| 2026-11-30 | Added `scripts/copy-image.sh`: builds the image and streams it over SSH to a host (here the NAS) as a `.tar.gz` (85 MB for 0.14.0); tested with a local stand-in for `ssh`, then `docker load` of the archive restored both tags. NAS SSH setup (section 8) not done yet |
| 2026-11-30 | `scripts/copy-image.sh`: SSH port (`host:port` or `COPY_PORT`), user name asked at the start, password when no key is accepted, asked once (one shared connection, opened before the build); the environment now wins over `.env.copy`. Tested against a throwaway password-only SSH server on port 2222 |
| 2026-11-30 | `scripts/copy-image.sh` also points the symlink `markling-latest.tar.gz` at the archive it copied, so scripts on the NAS load a fixed name. Fixed copying an older version with `--no-build`: the archive also held the image tagged `latest` (two images, and the wrong `latest` once loaded); now that version is tagged `latest` first. Tested against a throwaway SSH server |
| 2026-11-30 | The staging container on the NAS runs over HTTPS (set up by the user), so HTTPS features (PWA, service worker, offline) can be tested there |
| 2026-11-30 | Made `icon-512.png` and `icon-maskable-512.png` (from `icon-maskable.svg`) with `rsvg-convert` in a throwaway Debian container, as decisions.md (App icon) records |
| 2026-12-01 | The image build cross-compiles: the Dockerfile's build stage runs on the build machine's platform and the runtime stage runs no commands, so an arm64 host builds the amd64 image without emulation. Added the Raspberry Pi 4 setup (step 9) |
| 2026-12-01 | `scripts/build-image.sh` and `scripts/copy-image.sh` take `--platform amd64` or `arm64` (or `PLATFORM`, also in `.env.copy`; default amd64); the Bun compile target follows the image platform, and `copy-image.sh` refuses to copy an image built for another platform |
| 2026-12-01 | On the Pi, `docker compose up` in the fresh clone failed: Docker created the missing `./data` as root and the server (UID 1000) could not write to it, so nothing listened on port 3000. The repository now keeps an empty `data/.gitkeep`, and the server says how to fix an unwritable data folder instead of only EACCES |
| 2026-12-01 | On the Pi: the dev server runs and answers on port 3000. Documented the Claude Code CLI setup (native installer, tmux, permission rules, memory from the VM, a Windows SSH host that opens the Claude session). Steps in this file are now plain bullets instead of checkboxes |
| 2026-12-01 | Development moves to the Pi, driven from Claude Desktop on Windows (the only thing installed there) through an SSH session: Claude Code runs on the Pi, installed by Desktop; the browser pane on Windows opens the dev server on the Pi. Replaced the CLI-in-tmux setup in step 9; the VM stays documented as an alternative |
| 2026-12-01 | Pulled the Playwright image (`mcr.microsoft.com/playwright:v1.65.1-noble`, 3.6 GB) on the Pi for headless browser tests by Claude, against a throwaway Markling with the sample notes; first used to try link suggestions on desktop, touch and emulated Android. Kept for later tests (step 9) |
| 2026-12-01 | Dependencies checked: npm packages, Bun 1.4.5 and Debian trixie-slim (13.8) are all current; next check no earlier than 2026-12-02 |
| 2026-12-01 | Headless browser test of the table of contents (desktop at 1400×900, emulated Pixel 7) with the Playwright image. Playwright's hover and tap refuse an element that something opens over it, or that is not shown yet: move the mouse to the element's box, or tap its coordinates, instead |
| 2026-12-01 | Headless browser test of quick notes offline with the service worker: Chromium registers it only on a secure origin, and ignores `--unsafely-treat-insecure-origin-as-secure` here, so the test script forwards `localhost:3000` inside the Playwright container to the throwaway Markling (a few lines of `node:net`) and opens `http://localhost:3000`; `context.setOffline(true)` then serves the kept shell. The script must `process.exit()` at the end, or the forwarder keeps Node running |
| 2026-12-01 | Offline tests must also run against the production image (`scripts/build-image.sh --platform arm64`, then the image on the test network instead of `oven/bun`): the development server does not split the client code into chunks, so it hid a bug where the installed app could not open offline |
| 2026-12-02 | Dependencies checked: npm packages, Bun 1.4.5 and Debian trixie-slim are all current; next check no earlier than 2026-12-03 |
| 2026-12-02 | Headless browser test of reading recent notes offline on the production image (arm64, emulated Pixel 7): kept notes open offline from a cold start, the "Cannot connect" screen lists them, logging out deletes the `markling-offline` database |
| 2026-12-02 | Added `turndown` 7.2.5 (and `@types/turndown` 5.0.6 for development): pasting rich text as Markdown in the editor. Both current; no GFM plugin (the original is unmaintained since 2022), its few rules are ours |
| 2026-12-03 | Dependencies checked: npm packages, Bun 1.4.5 and Debian trixie-slim (13.8) are all current; `bun.lock` now records the `^` ranges `package.json` gives `turndown` and `@types/turndown`; next check no earlier than 2026-12-04 |
| 2026-12-03 | Tests made fast and steady on the Pi: 665 tests in 9 s instead of 172 s, which timed out three of them. `/tmp` is a tmpfs in the dev container (`tmpfs` in `compose.yaml`, `--tmpfs /tmp:exec` with plain Docker), so the throwaway data folders and SQLite files of the tests no longer sync to the SD card; tests hash passwords at a low cost; `bun run test` sets a 30 s timeout that also covers hooks (`setDefaultTimeout` in a preload does not); `bunfig.toml` prints only failing tests. The permission rules above now allow `bun run test` instead of `bun test` |
| 2026-12-03 | Image build made faster on the Pi: a clean amd64 build took 5 min 51 s, though the install, type-check and compile take under 10 s; the rest was the SD card writing layers (CPU idle, 70–98 % I/O wait). The build stage is now one `RUN`: sources bind-mounted instead of copied, the work in a tmpfs so `node_modules` is never a layer, the Bun package cache in a cache mount, and only the executable and the entrypoint written out, which the runtime stage copies as one layer. A clean build now takes 3 min 25 s and a rebuild after a source change 2 min 20 s, still almost all disk writes of the 115 MB executable: a USB SSD for Docker's data would cut the rest. `bun.lock` is now required (it is committed) |
| 2026-12-03 | Pruned Docker on the Pi: 41 old `markling` tags and 11.8 GB of build cache, the disk from 83 % to 38 % used. `scripts/build-image.sh` now prunes after each build (`--no-prune` skips it): keeps the 3 newest versions (`KEEP_IMAGES`) and `latest`, removes dangling images, trims the build cache to 2 GB (`CACHE_SIZE`). Tested with made-up old tags: 0.1.0, 0.9.0 and 0.10.0 went, the two newest stayed |
| 2026-12-04 | Dependencies checked: npm packages, Bun 1.4.5 and Debian trixie-slim (13.8) are all current; next check no earlier than 2026-12-05 |
| 2026-12-04 | Added `web-push` 4.0.0 (and `@types/web-push` 3.6.4 for development): the notifications of tasks due. Both current. Version 4 is an ES module with named exports only (`import * as webpush`), while the types still describe version 3; the functions used (`generateVAPIDKeys`, `sendNotification`) are the same |
| 2026-12-04 | Headless browser test of the phone toolbar scrolling sideways (emulated Pixel 7, and at 360×640 in dark theme): the row scrolls inside a 53px bar, the faded edge follows the scroll, and the editor keeps the focus while the buttons are tapped. Scroll the row from script (`scrollLeft`): Playwright's touch emulation has no swipe |
| 2026-12-04 | Headless browser test of the notifications of tasks due (emulated Pixel 7, secure origin through the `localhost` forwarder): the Account section, Send now, and a push delivered to the service worker with DevTools (`ServiceWorker.deliverPushMessage`, the registration id from `ServiceWorker.workerRegistrationUpdated`), read back with `getNotifications()`. Subscribing cannot be tried there: Playwright's contexts are incognito, where Chrome has no Push API, and the headless shell reports notifications as denied (launch with `channel: "chromium"`). A real subscription is tried on the NAS staging container |
| 2026-12-04 | `.env` on the Pi was missing, so the dev container ran on UTC (the Account page said "08:00 (UTC)"; searches and the journal changed day at 01:00 local). Wrote `TZ=Europe/Rome` into it, as README → Development says; the dev server must be restarted to pick it up |
| 2026-12-04 | Added `yaml` 2.9.1 (current; no dependencies of its own): writing config.yaml from the Settings page while keeping its comments |
| 2026-12-04 | Headless browser test of the Settings page (emulated Pixel 7, light and dark, and desktop at 1300×900): saving each option into a fresh config.yaml, a hand edit meanwhile refused with the file shown again, a bad map address refused under its option, every option back to the default. The sticky Save bar first sat behind the phone's bottom bar: check sticky and fixed elements with a viewport screenshot, since full-page screenshots repeat the fixed bars mid-page |
| 2026-12-04 | Headless browser test of the sticky Save bar while scrolling (emulated Pixel 7, desktop, and narrow with `keyboard-open`): its box read at several scroll positions up to the end of the page, so a slide of a few pixels shows as numbers. keyboard.ts recomputes `keyboard-open` on every resize, so set the class after resizing the viewport, not before |
| 2026-12-09 | Headless browser test of nesting list items in the editor (desktop at 900×800): typing with a short pause between keys, Tab and Shift+Tab, then the rendered note read back after Done. Markdown's Backspace deletes a whole list marker at once, so a script replaces a marker by selecting it (Shift+Home) and typing over it |
| 2026-12-09 | Dependencies checked: Bun 1.4.5 and Debian trixie-slim (13.8) are current; `hono` 4.13.23 → 5.0.0 (major) with a few `@lezer` patches. Nothing in the code needed adapting: type-check and the 756 tests pass, and the production image (arm64) starts and answers `/api/health`; next check no earlier than 2026-12-10 |
| 2026-12-09 | Headless browser test of notes changed elsewhere shown by themselves when idle (desktop at 900×800): the file rewritten in the throwaway data folder (mounted in the Playwright container too), and the page's timers run with Playwright's fake clock (`page.clock.install()`, then `runFor`) instead of waiting minutes. Advance it a second at a time with short real pauses between: a jump past 8 s aborts a request still on its way (`api()` gives each one a timeout, which the fake clock runs too) |
| 2026-12-09 | Headless browser test of the due-date suggestions (desktop at 900×800 and emulated Pixel 7): typing `[due: `, a word narrowing the list, a click in an existing date, the phone toolbar's due, and Pick a date…. The native picker does not show in headless Chromium: the script sets the hidden date field's value and fires `change`. A throwaway data folder is owned by the container's root afterwards: copy samples into a new folder for the next run |
| 2026-12-09 | Headless browser test of the repeat suggestions and the Repeat dialog (emulated Pixel 7, light and dark, and desktop at 900×700): the list, Custom… and the dialog (On days, Every with a number and unit, its preview, Set, Enter), the editor focused again after it, and a tap into a written rule reopening the dialog on it |
| 2026-12-09 | Headless browser measurement of widgets while a page loads (emulated Pixel 7, the sample Dashboard, searches slowed to 1.5 s with `page.route`): the cumulative layout shift read with a `PerformanceObserver` added by `addInitScript`, against the previous commit run beside it from a `git worktree` (its own container; `node_modules` mounted from the repository onto an empty folder made first, the worktree being mounted read only). Offline simulated by aborting `/api` requests (`route.abort("internetdisconnected")`) |
| 2026-12-09 | Headless browser test of notes drawn from the kept copy (emulated Pixel 7, `/api` slowed to 0.8 s): a `requestAnimationFrame` loop in `addInitScript` counts the frames painted with an empty note body or "Loading…"; in-app navigation by `history.pushState` and a `popstate` event (a `page.goto` reloads the page, which empties memory); a note changed meanwhile through the API |
| 2026-12-09 | Added `@codemirror/search` 6.7.3 (current; its only new dependency is `crelt`, already there through other CodeMirror packages): find and replace in the editor |
| 2026-12-09 | Headless browser test of find and replace (desktop at 900×800, light and dark, and emulated Pixel 7): Ctrl+F and the toolbar's button, typing, Enter and Shift+Enter, an invalid and a valid regular expression, Replace all and a single Undo, In selection over a selection made with `getSelection().setBaseAndExtent` on the editor's lines, Escape closing the bar then reaching Done. The throwaway server ran as the host user (`-u 1000:1000`), so its data folder can be deleted without root. An exception while the editor's code loads shows only as "The server cannot be reached": log the error to the console in note-view.ts's catch to see it |
| 2026-12-09 | Headless browser test of column selection (desktop at 900×800, emulated Pixel 7): Alt held with `keyboard.down("Alt")` around a `mouse` drag, between points found from a DOM `Range` on the lines' text; the crosshair read with `getComputedStyle`, the selections counted as `.cm-selectionBackground` and `.cm-cursor` elements; on the phone, no `.cm-selectionLayer` at all |
| 2026-12-09 | Column selection over a wrapped paragraph in the headless browser: the line's rows counted from its height over its `line-height`, Alt-drag from the first row to the last, the selections counted and a character typed into each. Go to the top first (Ctrl+Home): the editor does not draw lines far off screen, so they are missing from the page |
| 2026-12-09 | Headless browser test of the widget suggestions in the editor (desktop at 900×800, emulated Pixel 7): ```` ```q ```` and Enter (the block closed, the cursor inside), a space on the opening line, `so` and Enter then a value, Enter after a whole value ending the line, a bare ```` ``` ```` opening nothing, and a refused setting's mark and message. The text read back from the `.cm-line` elements, the lists from `.cm-tooltip-autocomplete li` |
| 2026-12-09 | Headless browser test of the Widget dialog (desktop at 1200×850, emulated Pixel 7): Configure… from Ctrl+Space on a block with a bad setting under a `##` heading (the dropped words named, the preview's title an `h3`), a title typed and a sort chosen, a preview link clicked without leaving, Update, one Ctrl+Z restoring the block; then ```` ```q ````, a space and Configure…, the Todo preset (its tasks drawn, boxes disabled) and Insert. Each run edits the note, so reset it between runs. Wait about 250 ms after a suggestion list appears before Enter: CodeMirror ignores Enter for 75 ms after a list opens |
| 2026-12-09 | Headless browser test of the editor's selection (desktop at 900×700, light and dark, and emulated Pixel 7): Ctrl+A over a widget, inline code, a tag, a highlight and an attribute, screenshots compared; the selection layer's `z-index` and `pointer-events` read with `getComputedStyle`; a click inside the selection (`.cm-selectionBackground` counted: none left) and typing there, then a drag selecting again |
| 2026-12-09 | Headless browser test of Fix… on a broken widget (desktop at 900×700, emulated Pixel 7): a note with another widget and a heading above the broken one, Fix… opening the editor and the dialog on the right block (its dropped settings and search read back), Update, Done, and no error left in view mode |
| 2026-12-09 | Headless browser test of the language suggestions after a fence (desktop at 900×700, emulated Pixel 7): ```` ```j ```` and its list, `av` narrowing it, picking `javascript`, the block closed and the code typed inside coloured (`.tok-keyword` counted) |
| 2026-12-09 | Headless browser check of the editor's spacing around a code block being typed (desktop at 900×700): each `.cm-line`'s height and `cm-gap-*` classes dumped after ```` ```q ````, ```` ```python ```` and ```` ```sh ````. Escape with no suggestion list open means Done: a script that presses it to close a list leaves the editor when there is none |
| 2026-12-09 | Headless browser test of the Templates page (desktop at 1100×800, emulated Pixel 7): Settings → Edit templates, the list (Default and Journal first), New template refusing a taken name in another case then copying Default, `{{` suggestions and the placeholders' marks (their colour read with `getComputedStyle`, in a heading too), no attach or location button, rename from the top bar (which a template keeps tappable while editing), Done back to the list, Reset on Default, and delete. The samples have a `Meeting` template already: pick other names in scripts, and match dialog fields by `input[name=…]` ("Name" also matches the title button's label) |
| 2026-12-09 | Headless browser test of the Settings page as rows (emulated Pixel 7; desktop at 1100×900, light and dark): each change saved at once and read back from the throwaway `config.yaml` (journal switch and folder with Enter, the notification's time, the map choice, the skipped names left by a click elsewhere, then Reset). Read only the file's active lines: its commented-out examples hold the same values. Start each run from a fresh `config.yaml` (delete it and restart the container): a switch left on by the last run is turned off by the next tap |
| 2026-12-09 | Headless browser test of the Templates page as Settings rows and the template editor's line of actions (emulated Pixel 7, desktop at 1100×800): the whole flow again (create, `{{` suggestions, Rename… and Delete… above the editor, Reset on Default), and the placeholders' colour checked on screen |
| 2026-12-09 | Headless browser test of the Account page as rows (emulated Pixel 7, desktop at 1100×900, dark): a second device logged in from another context (an iPhone user agent) so End and Log out others show, Log out others accepted (`page.once("dialog", d => d.accept())` for its `confirm`) and the rows counted before and after, Change… opening the password dialog. The notification switch cannot be tried over plain HTTP: the row shows why instead |
| 2026-12-09 | Headless browser test of importing notes (emulated Pixel 7, desktop at 1100×900 dark): ZIP files made with Python's `zipfile` (folder entries, a `__MACOSX` folder, a refused name), chosen with `setInputFiles` on the hidden file input; the conflict dialog, one choice changed with `selectOption` on its `select` (found by its label), Import, the result dialog listing the skipped file; a ZIP of a single folder imported at once from inside it. The notes folder read back from the throwaway data folder |
| 2026-12-09 | Ownership and times of imported files checked on the production image (arm64), started as root with `PUID=1234 PGID=1234` as in the README, over a data folder prepared as root from an `oven/bun` container (a note owned by `1500:1234`, mode 664). The import driven by a Bun script on the container's network (setup code from the log, cookie from `/api/auth/setup`, then `POST /api/import` and `/api/import/:id`), the result read with `ls -ln --time-style=full-iso` from another container, as the files belong to users the host user is not |
| 2026-12-09 | Headless browser test of importing a Markling download (emulated Pixel 7): the throwaway data folder of an earlier run zipped with Python (`.auth`, `config.yaml`, `notes`, `templates`, one template changed) and imported into a fresh copy of the samples; the dialog's note and its `Template Meeting` choice, then the templates folder, `config.yaml` and `.auth` read back unchanged but for the chosen template |
| 2026-12-09 | Headless browser test of Markdown files dropped as notes (desktop at 1100×800, emulated Pixel 7): drops simulated with a `DataTransfer` built in the page (`items.add(new File(…, { lastModified }))`) and `dragenter`, `dragover`, `drop` dispatched on `main` or `.cm-content`; the outline screenshotted between `dragover` and `drop`; the created file's bytes and time read back from the throwaway data folder. CodeMirror places a dropped file by the event's coordinates, so give them inside the line meant |
| 2026-12-09 | Headless browser test of ZIP files dropped (emulated Pixel 7): the test ZIP files read in Node and passed to the page as base64 to build the `File`; on Home Import then the import's conflict dialog and result; in the editor a `.md` and a `.zip` dropped together (the note dialog, Insert here, then Import or attach?, Attach), and a second `.zip` imported. Match buttons with `exact: true`: the toolbar's paperclip is also named Attach… |
| 2026-12-09 | Headless browser test of Create and link in the editor (desktop at 1100×800): a `.md` dropped at the end of a line (coordinates from that `.cm-line`'s box), its name taken (numbered) and its link written shortest; two files linked one per line; the `.cm-line` texts read back |
| 2026-12-09 | Headless browser test of table editing (desktop at 1000×800, emulated Pixel 7): the editor draws only the lines near the screen, so the script presses ↓ from the top until the table's row is drawn before clicking into it; the toolbar's groups read with their `hidden` state, the table's lines read back from `.cm-line` elements after Tab, Enter, the buttons and Alt+↑. A second run logs in with `POST /api/auth/login`: the setup code works once |
| 2026-12-10 | Dependencies checked: Bun 1.4.5 and Debian trixie-slim (2026-11-23) are current; `hono` 5.0.0 → 5.0.1. Type-check and the 913 tests pass, and the production image (arm64) builds; next check no earlier than 2026-12-11 |
| 2026-12-10 | Headless browser test of agent access (emulated Pixel 7; desktop at 1100×900, dark): Settings → Agent access, the MCP server switch tapped (it stays off while the password dialog is open), a wrong password then the right one, the switch on and `config.yaml` saved; Account → Agent access, New…, a read-and-write token made, its secret shown once, the rows read back after Done. Rows and dialogs found by their group's heading (`section` that has the heading) and `dialog.password-dialog` / `dialog.token-dialog` |
| 2026-12-10 | Added `@modelcontextprotocol/server` 2.5.0 (the MCP SDK's version 2, released 2026-12-08; its only other dependencies are `@modelcontextprotocol/core`, `@opentelemetry/api` and `zod`) and `zod` 4.6.7 for the MCP server, and `@modelcontextprotocol/client` 2.5.0 as a development dependency for its tests. Version 1 (`@modelcontextprotocol/sdk` 1.32.2) was left aside: it depends on Express and its own Hono 4. Type-check and the tests pass, and the production image (arm64) answers a search on `/api/mcp` with a token made on the Account page |
| 2026-12-10 | Headless browser check of the new token dialog's `claude mcp add` command (emulated Pixel 7), and the token used at once on `/api/mcp` from the page (`fetch` with `Authorization: Bearer`) |
| 2026-12-10 | REST API tried on the production image (arm64) with `curl`, as in docs/api.md: a token made through `POST /api/tokens` with the setup session's cookie and the password, then quick capture, an append to today's journal entry, a search, an upload, and a request without the token (401). Without `TZ` the container's clock is UTC, so quick-capture names and journal dates follow UTC |
| 2026-12-10 | Headless browser test of OAuth's consent page (emulated Pixel 7): a client registered with `fetch` from the Playwright script (a loopback redirect), `/oauth/authorize?…` opened logged out (login first, the address kept), a wrong then the right password, Allow; the redirect caught with `page.route` on the loopback address, its code exchanged for a token with `fetch`; the connected app read back from the Account page; an unregistered `client_id` shown as an error with no redirect |
| 2026-12-10 | Headless browser test of turning the MCP server off in Settings (desktop at 900×900): the `confirm` caught with `page.once("dialog")`, its message read, Cancel (`dismiss`) leaving the switch on, OK (`accept`) turning it off; the tokens left read back with `fetch("/api/tokens")` and the server's log line |
| 2026-12-10 | Headless browser test of the caret on blank lines (desktop at 700×500, emulated Pixel 7, Chromium and WebKit): the drawn caret's box and the lines' boxes measured, and where clicks and taps 2px from a blank line's edges land, compared with the old CSS by stashing the change (the dev server picks the CSS up again on reload). The native caret of a touch screen cannot be checked there: it does not show in screenshots, and an empty line's collapsed selection has no client rect |
| 2026-12-10 | Headless browser test of the app page's Content Security Policy, against the development server and a production build (`bun build --compile`) run side by side (desktop at 1100×800): violations collected from the console and a `securitypolicyviolation` listener (`addInitScript`) while going through Home, a note with code and images, the editor, Settings, Account and a search; then an inline script and an `onerror` handler injected to see them refused. `page.evaluate` itself is not held to the policy (Playwright's own code runs through DevTools), so test what the page would do, not what a script calls. The Playwright container's `node_modules` in a mounted folder belong to root: remove them with a container |
| 2026-12-10 | Headless browser test of HTML tags in notes (desktop at 900×1000, light; 412×900, dark): a note with every allowed tag, other HTML, an unclosed tag, a comment, a folded section and a table; the elements counted in view mode, the section opened by a click, the editor's spans for each line holding `<` with their computed colour against the line's, and the Help dialog scrolled to its HTML rows. `?` opens Help from the keyboard on a desktop-sized context, not in the Pixel 7 emulation (touch) |
| 2026-12-10 | Headless browser test of YAML frontmatter (emulated Pixel 7; desktop at 1000×800, dark): a note with frontmatter (a list of tags, a due date, a long description, a nested mapping) written into the throwaway data folder before the server started; Properties closed then opened by a click on its summary, the headings and table-of-contents dashes counted (only the note's own heading, no dashes), a `status:planned` search, and the editor's dimmed `---` lines and keys. The client bundle grows by about 100 KB minified with the `yaml` package |
| 2026-12-10 | Headless browser test of typing a key into frontmatter (emulated Pixel 7): the cursor put at the end of a key's line by clicking its `.cm-line`'s box, End, Enter, a key typed a letter at a time, and the first lines' heights read after each step (all 24px, no setext heading while the colon is missing) |
| 2026-12-10 | Headless browser check of frontmatter as one block of pills (emulated Pixel 7): the same note as the first frontmatter test, `p.frontmatter` waited for and screenshotted; the pills wrap as one paragraph above the note's heading, the nested `host` not shown |
| 2026-12-10 | Headless browser test of closed tasks last (emulated Pixel 7): a `Groceries` note with `[tasks: done last]` written into the throwaway data folder, the order of `ul.done-last > li` read after a tap (still in place), after the 1.5 s pause (moved), after two quick taps (moved together after the last) and after unticking (back in its place); the file read back through `/api/note` in its original order |
| 2026-12-11 | Headless browser test of folded closed tasks (emulated Pixel 7): the Shopping list sample, its pantry's fold read closed then opened by tapping its summary, still open after a tick moved an item in and after an untick moved one out, closed again, and opened by `#L32`. A tap on a `<summary>` shows Chrome's blue tap highlight unless `-webkit-tap-highlight-color` is transparent |
| 2026-12-11 | Headless browser test of moving list items (emulated Pixel 7; desktop at 1100×800): the toolbar row scrolled to Move up from script (`scrollLeft`), the buttons tapped by their coordinates, the editor's text read from its `.cm-line`s and the focus checked to stay in `.cm-content`; on the desktop, Alt+↑ twice in a numbered list and the button clicked. The desktop toolbar holds each move button twice (the table group, hidden), so pick the visible one (`:visible`) |
| 2026-12-11 | Headless browser test of a first start (emulated Pixel 7): the throwaway Markling given an empty folder as its `/data` instead of a copy of `samples/`, so it writes `Home.md` with its guide itself; the password set through the setup code, then Home read top to bottom (a full-page screenshot) for widget errors and the missing note's link |
| 2026-12-11 | Mermaid spike, nothing added to the project (scratch folder; `mermaid` 12.4.1, `happy-dom` 21.0.4): `mermaid.parse` in Bun needs no DOM once DOMPurify's functions are stubbed (its output is unused there), runs in a `bun build --compile` executable on Debian trixie-slim (+5.6 MB, about +20 MB memory on import, +40 MB with every diagram type loaded), about 15 ms a parse when warm, the same results when called concurrently. Headless browser test of the app page's CSP with Mermaid bundled by `bun build --splitting` (80 chunks, 5.6 MB; one flowchart fetches 14 files, 2.2 MB uncompressed, about 1.5 s on the Pi): every diagram type drawn with no violations. Text in a diagram was tested for markup and requests by putting `<img src=/leak-…>` into labels and counting requests to `/leak-*` with `page.on("request")`: `%%{init}%%` and `config:` directives can turn `htmlLabels` back on and add `themeCSS`, unless those keys are in Mermaid's `secure` list |
| 2026-12-11 | Dependencies checked: Bun 1.4.5 and Debian trixie-slim (13.8) are current; `@codemirror/view` 6.44.2 → 6.44.3; next check no earlier than 2026-12-12 |
| 2026-12-11 | Added `mermaid` 12.4.1 (current), for diagrams, and `dompurify` 3.5.1 (current) as a direct dependency: Mermaid's own, stubbed on the server before Mermaid is imported, so both must stay one copy (`bun.lock`; check with `find node_modules -path '*dompurify/package.json'`). Mermaid's chunks add about 5.6 MB to the client and 5.6 MB to the executable. `codemirror-lang-mermaid` not taken: last published 2023 |
| 2026-12-11 | Headless browser test of diagrams on the production image (arm64; emulated Pixel 7 and desktop at 1100×900, light and dark) and on a development server beside it for the look of every type (desktop at 1000×900): a note with a flowchart, a sequence, a broken diagram, one whose `%%{init}%%` and labels try HTML and CSS, and a mind map, and one with nine more types. Figures and `.diagram-error` counted, the computed font of every `text`, `tspan`, `div` and `span` in them read, requests to `/leak-*` counted with `page.on("request")`, a node's fill read before and after setting `data-theme` (redrawn), the editor's `tok-*` spans in the fences listed, and the Settings switch turned off (blocks as code) and on. Draw a theme with `document.documentElement.dataset.theme`; screenshot one diagram with `locator.screenshot` |
| 2026-12-11 | Added `@iconify-json/fa7-solid` 1.2.5, `@iconify-json/fa7-regular` 1.2.3 and `@iconify-json/fa7-brands` 1.2.4 (all current; Font Awesome Free 7.3, CC BY 4.0), and `@iconify/types` 2.0.0 for development: icons in diagrams |
| 2026-12-11 | Headless browser test of icons and HTML labels in diagrams (development server, desktop at 1100×900, light and dark): Font Awesome icons in labels and as an icon shape counted and screenshotted; labels holding `<img>`, `style` with `url(…)`, `<a href>`, SVG `<image>`, `<iframe>`, `<object>`, `<style>`, `onmouseover`, `data-` and `class` attributes, and directives and a `config:` header widening the allowlist: requests to `/leak-*` and dialogs counted, the elements left in each `foreignObject` listed with their attributes, labels hovered. Check that Mermaid's own SVG keeps its classes and `url(#…)` markers (`g.node`, `[marker-end^=url]` counted): DOMPurify's hooks also see the whole SVG |
| 2026-12-11 | Headless browser test of the table of contents while editing (desktop at 1400×900, emulated Pixel 7; development server, a 6-section note): dashes, hover list, choosing a heading (line lands exactly under the top bar on the page and in the touch screen's own scrolling box, the cursor and focus unmoved, no keyboard), the mark following, a typed heading adding a dash, a `#` in a code block left out. CodeMirror's `scrollIntoView` with `yMargin` left the line one top bar too low, so the editor scrolls the box itself. The Playwright container's scratch folder belongs to root: remove it with a container |
| 2026-12-11 | Headless browser test of renumbering after deleting numbered items (desktop at 1200×800): lines selected with Shift+↓ then Delete or Ctrl+X renumber the rest, one Ctrl+Z restores numbers and lines together. Ctrl+Shift+K is the link shortcut, not CodeMirror's delete line |
| 2026-12-11 | Headless browser test of the toolbar's Widget button (desktop at 1300×800, emulated Pixel 7 with the toolbar row scrolled to its end): the dialog opens on the empty block, Escape takes the block out, the Todo preset and Insert write the widget, the focus is back in the editor, one Undo returns to the empty block |
| 2026-12-12 | Dependencies checked: no npm package outdated; Bun 1.4.5 and Debian trixie-slim (2026-11-23) are current |
| 2026-12-12 | Headless browser test of history and the bin (emulated Pixel 7; desktop at 1200×800, dark): the Bin row in the menu, the clock beside the bin in the name dialog, delete with an attachment then Undo from the toast, the Bin page with an image thumbnail, the clash dialog (Restore dimmed until a choice) and Keep both, the history list with line counts, a version rendered and its changes from now, the page of a link to a note in the bin, the Account page's History and bin row. Saves for versions made with `page.request` (sharing the page's login) and an `Origin` header, which the same-site check needs |
| 2026-12-12 | Headless browser test of the History and bin rows on the Settings page (emulated Pixel 7): a number saved with Enter writes `history:` under its example in config.yaml; 0 is refused in the row with its hint. It found numbers refused by `PATCH /api/config` (only text, switches and lists were taken), fixed in the same version |
| 2026-12-12 | Headless browser check of every dialog on phones (17 dialogs, at 412×915 like a Pixel 10, the same with text at 115 % as with Android's larger text, and at 360×780): each action row on one line, no element wider than its dialog, and no button whose text breaks over lines (counted with `Range.getClientRects` over each button's text: dialogs let long words break, so overflow alone misses "Cance / l"). Run against the version before the fix too, to see it fail there |
| 2026-12-12 | Headless browser check of a binned note's history on phones (360 and 412 px): the page's width (`scrollWidth`) on the Bin page, its dialog, the history list, a version, its changes and the Settings page, and the actions above the bottom bar once scrolled to the end. "Changes from the latest" made the page 376 px wide at 360, which shifted it sideways and moved the bottom bar; fixed |
| 2026-12-12 | Headless browser check of the search page's term suggestions on phones (emulated Pixel 7, and at 360×780) for `is:`, `fo` and `#`: in each row, the term's text (its `Range.getClientRects`) ends before the explanation starts, and no row or page is wider than the screen. At 360 px, `is:unresolved` ran over "a link to a note not there yet", the explanation never shrinking; fixed, the long ones now wrap on two lines |
| 2026-12-13 | Dependencies checked: hono 5.0.1 → 5.0.2; Bun 1.4.5 and Debian trixie-slim (2026-11-24) are current. Added `temml` 0.14.1 and `mathjs` 15.3.0 for math (their chunk: 930 KB minified, 270 KB compressed); typecheck, tests and an image build after |
| 2026-12-13 | Headless browser test of math and calculations (emulated Pixel 7, light; desktop at 1100×900, dark): a note with `$…$`, money amounts in dollars, a `$$` block, a ```` ```math ```` block, a ```` ```calc precision=2 ```` block using an attribute, units and a line with a mistake, inline `` `=…` `` values and a broken formula; counted the `math` elements, read each calc line's text and the inline values, the page's width (no wider than the screen), the font of `math`, then the editor's colours and the Math row on the Settings page. It found "$5 and $10. Roots: $x$" read as one formula (Pandoc's rule), fixed by requiring the first `$` to close. The Playwright image has no math font: `\sum` and `\int` are drawn small there |
| 2026-12-13 | Headless browser test of list blocks (emulated Pixel 7, light and dark; and at 360×780) on the sample Shopping list: a tick moves the item at once, two items added in a row with Enter keep the focus in the field, adding an item already ticked unticks it, × then Undo puts it back at its place, Remove ticked, the fold of five, the file read back through the API and the page reloaded, the history making one version of the run, no page wider than the screen. It found the table of contents' rail (44px wide on a phone, at mid-screen) taking the taps of the × under it: each × scrolled to the rail's height and hit-tested with `elementFromPoint` (those in a closed fold left out); fixed |
| 2026-12-13 | Headless browser check of the list blocks' new layout (emulated Pixel 7): the order in each list (open items, field, ticked items, actions) read from the page for `done=fold`, `show` and `hide`, the actions' size, border and colour, the fold's summary keeping its triangle (`display: list-item`, 44px), and the field keeping the focus through two items added in a row |
| 2026-12-13 | Headless browser check of list blocks' + against their × (emulated Pixel 7, 800 px, 1400 px): the horizontal centres of every visible × and of + compared per list, and the open items' tops (one column). It found lists drawn in the query widgets' two columns from 768 px, each × under its item, missed by the phone-only checks before; fixed |
| 2026-12-13 | Headless browser test of reordering list items: a mouse drag at 1400×900 (`page.mouse` down, moved in 8px steps, up; the list scrolled into view first, as events outside the viewport land nowhere), and on an emulated Pixel 7 a quick swipe (nothing dragged) and a long press then a drag, sent as Chrome touch events through a CDP session (`Input.dispatchTouchEvent` touchStart, a 550 ms wait, touchMoves, touchEnd: Playwright's touchscreen has only tap); the order read from the page and the file from the API, the page's scroll position during the drag, a click and a tap still ticking, and Alt+↑/↓ with the focus following. Reset the note between runs: each run reorders it |
| 2026-12-13 | Headless browser check of larger task boxes on phones (emulated Pixel 7, and 1400 px), in a note (open, done, doing, cancelled), a query widget, a list block and search results: each box's size (17.5 px, 14 on desktop), in a note its left edge against the paragraph's, the text after it against a plain item's (a `Range` over a character), its middle against the text's and the item's height unchanged; the search box's middle against its first line; the page no wider than the screen |
| 2026-12-14 | Dependencies checked: hono 5.0.2 → 5.0.3 (and minor updates in the lockfile); Bun 1.4.5 and Debian trixie-slim (2026-11-23) are current; typecheck, tests and an image build after |
| 2026-12-14 | Headless browser test of the note's footer (emulated Pixel 7, light; desktop at 1280×900, dark): open and folded on Garden plan and Welcome (at the top, no folder), the toggle's `aria-expanded` and the cookie, the state kept across a reload and another note, the chips' labels and links (two notes named Ideas shown by path), no page wider than the screen. The table of contents' rail took the chevron's tap while the page scrolled (Playwright scrolls the element into view first): scroll it to mid-screen, wait two seconds, check `elementFromPoint`, then click. A proposal was first tried by rebuilding the footer in the page with `page.evaluate` and `addStyleTag`, before writing the code |
| 2026-12-14 | Headless browser test of printing (desktop at 1280×900, dark theme): Markdown showcase, Garden plan and Shopping list printed to A4 PDFs with `page.pdf` after dispatching `beforeprint` (Playwright's `pdf` does not send it), then `afterprint`, and the PDFs read back as images: light colours, the title once, folded sections open, controls gone, page breaks. Check after `afterprint` that the folds closed again and the link marks are gone |
| 2026-12-14 | Headless browser test of deleting a numbered list's first item in the editor (desktop at 1100×800): the note's text replaced with `keyboard.insertText` (typing it would trigger list continuation on Enter), the cursor put at the end of `1. One`, then Shift+Home with Backspace or Delete, Backspace by Backspace, Shift+Down and Delete, Undo, and the second item instead; the editor's text read from `.cm-line`. Ctrl+Shift+K is a Markling shortcut (a link), not CodeMirror's delete line |
| 2026-12-15 | Dependencies checked: markdown-it 15.0.3 → 15.1.0 (linkify-it 6.1.1 → 6.1.2); Bun 1.4.5 and Debian trixie-slim (2026-11-24) are current. Vulnerability check added to the daily check: `bun audit` finds none in 244 packages, and Bun's four security advisories (the latest GHSA-p268-p2w7-qr8x) are all fixed by 1.4.5; typecheck, the 1220 tests and an image build (arm64) after |
| 2026-12-16 | Dependencies checked: no npm package outdated, `bun audit` finds no vulnerabilities in 244 packages, Bun 1.4.5 is current and fixes its four published advisories, Debian trixie-slim (2026-11-23) is current |
| 2026-12-16 | Headless browser test of the search page's folding "Try" (emulated Pixel 7, and desktop at 1280×800): open at first with its nine examples, folded by its line, the cookie set, kept folded after a reload, hidden while the box has a query and back (still folded) when it is cleared, opened again with the cookie removed; no page wider than the screen |
| 2026-12-16 | Headless browser test of Help while editing: at 1024, 1100 and 1280 px, the top bar's Help shown only while editing, opening the dialog at Writing, Escape giving the focus back to the editor, and the desktop toolbar's rows counted with and without a button added (hiding it with `display: none`: one more made it wrap at 1100); on an emulated Pixel 7, Help last in the toolbar, scrolled to with `scrollLeft`, and none in the top bar |
| 2026-12-16 | Headless browser test of the eight folds (desktop at 1280×900, emulated Pixel 7): the note's footer (open, folded, open again), a folded section in Markdown showcase, a list block's ticked items, the search page's Try, a Help section, Settings' skipped files (`/settings/config`), the Widget dialog's Text and the Delete dialog's Which ones (from the name's dialog, `Delete note…`); for each the row's height, the chevron's distance from its right edge, the cursor, the hover background with the mouse on the text, and a click or tap on the text toggling it. A dialog's hidden copies need `:visible` in the locator |
| 2026-12-16 | Headless browser check of the top bar's divider (desktop at 1280×700) on Home, a note, search, the Settings, attachments, templates and bin pages and an editor: the buttons shown (`display` not none) and whether a navigation button's `::before` draws the line, read with `getComputedStyle(el, "::before").content` |
| 2026-12-16 | Added `@fortawesome/fontawesome-free` 7.3.1 for development only (Font Awesome Free's metadata, for the icons' search terms: `scripts/icon-terms.ts` writes `src/client/icon-terms.json`; run it again after updating the package, a test fails until then); `bun audit` finds no vulnerabilities in 245 packages, none outdated |
| 2026-12-16 | Headless browser test of icons in notes (emulated Pixel 7 in the light theme, desktop at 1100×900 in the dark one): a note with `icon:` in headings, tasks, a table, a link, bold text, an unknown name, `/outline` with and without an outline style, escaped and in code, and in a Mermaid diagram's labels and icon shape; drawn icons and unknown ones (text and title) counted, the headings' `data-anchor`, the paragraphs' heights (an icon must not make a line taller) and the diagram's icons read back, screenshots looked at. The editor's suggestions: Welcome opened in the editor (E), `icon:mone` typed a key at a time with short pauses, the rows read (an SVG in each), the first taken with Enter, then `icon:bell/` for the outline styles; the colour of `icon:` in the editor read with `getComputedStyle`. Then on the compiled image (`markling:0.103.0`, arm64): icons drawn, `icon:dollar` suggesting `dollar-sign` first (the search terms' chunk loaded), no request failed. Files the Playwright container writes into a mounted folder belong to root: remove the folder through a container |
| 2026-12-16 | Headless browser test of the toolbar's Icon dialog (desktop at 1280×900 in the dark theme; emulated Pixel 7): the buttons of each toolbar listed; the desktop row's number of rows at 1100, 1150 and 1280px, with and without a copy of a button standing for Location (shown over HTTPS only); the dialog opened from the button, the tiles counted against those drawn (lazy SVG), the categories counted, a search typed, ↓ and → into the grid and Enter, the line read back with the editor's focus, Recent on reopening, a category and Outline, Escape; on the phone, the toolbar scrolled to the end from script and the button tapped at its coordinates, the dialog's size against the screen, the tiles per row and the focus (not the search) |
| 2026-12-16 | Headless browser test of the large dialogs on phones (emulated Pixel 7, desktop at 1280×900): Help, Widget and Icon opened from the editor's toolbar (Help from the top bar on a computer, by script), each one's box and corner radius against the screen, × clicked and the dialog gone (the Widget dialog's empty block gone too), the focus on opening; screenshots looked at |
| 2026-12-16 | Headless browser test of × in dialogs' title rows (emulated Pixel 7, desktop at 1280×900): Rename (from the note's title), its Delete confirmation, New note, Change password (Account page, Change…) and an attachment's dialog (Attachments page): × present or not, the element focused on opening, the title row's height, × closing the dialog; screenshots looked at |
| 2026-12-16 | Headless browser test of Rename and Cancel enabled only once changed (desktop at 1100×900): the note's dialog (a name typed, the original typed back, with spaces around it, a folder picked from the suggestions with ↓ and Enter, Cancel closing it), an attachment's (a folder with a trailing slash, a new name) and a template's (Meeting); each time the two buttons' `disabled` read |
| 2026-12-16 | Headless browser test of the reworked Widget dialog (desktop at 1280, 900 and 800px; emulated Pixel 7): opened from the toolbar, the visible settings listed (`offsetParent`) for an empty search, after Try This week, for `#garden`, with Last changed (the Changed checkbox read), with Files and for Tags; the block's text read; Cancel and Insert inside the screen; on the phone the Preview pane and its count; Configure on Widget playground's `show=tasks` block (the cursor put on its line by clicking its coordinates) and the dropped line read; screenshots looked at |
| 2026-12-16 | Headless browser check of the interface addresses on the Settings page (emulated Pixel 7, and desktop at 1280×800): both rows' addresses read back (from the page's origin), no page wider than the screen, the rows screenshotted |
| 2026-12-16 | Empty items at the end of a list: covered by renderer tests only (bullets, numbers, an empty task, several at the end, a list of only empty items, nested lists, an empty item inside a list); no browser test |
| 2026-12-16 | Headless browser test of zooming images and diagrams (emulated Pixel 7, and desktop at 1280×800, mermaid on in the throwaway `config.yaml`): sizes in the note (a wide flowchart, a small one, a large image, one with `\|120`, one in a link), the Zoom button shown only while shrunk; the viewer opened by a tap or click, the focus on the dialog, the % button, `+` and `0`, the wheel at the pointer, a mouse drag, a double click and a double tap, × and Escape. Pinch with two touch points through CDP (`Input.dispatchTouchEvent`), as Playwright's touch emulation has one finger; the theme switched while open (the SVG's id changes, the zoom kept). The throwaway server needs a restart to serve client changes |
| 2026-12-16 | Headless browser test of editing list items (emulated Pixel 7, the sample Shopping list with its table of contents): a tap on an item's text opens the field without ticking, Enter saves it (the file read back through `/api/note`), a tap on the box ticks, Escape cancels; the ticked items' count and its chevron end where the ×s do, clear of the rail (box edges read with `getBoundingClientRect`) |
| 2026-12-17 | Dependencies checked: `bun audit` finds no vulnerabilities in 245 packages, Bun 1.4.5 is current and fixes its four published advisories; mermaid 13.0.0 (a major version) is out, not yet taken: it changes how diagrams are drawn and is updated in a change of its own, with a browser test of the diagrams |
| 2026-12-17 | Updated mermaid 12.4.1 to 13.0.0 (a rewrite: labels as SVG text, plugins registered by hand) and added `@mermaid-js/plugin-icons` 13.0.0, both pinned exactly; `bun audit` finds no vulnerabilities |
| 2026-12-17 | Headless browser test of Mermaid 13 (desktop at 1280×900 in both themes, emulated Pixel 7): a note with all 21 diagram types the MCP instructions name, labels with formatting tags, Markdown strings, `icon:`, `fa:`, `fab:`, `far:`, `fas:` and an icon shape, and a broken diagram; drawn and failed counted, the font and text colour read, every diagram laid out in a grid on one screenshot and compared with the same note on Mermaid 12 (a second throwaway Markling run from a `git worktree` of the previous commit, its own `bun install`); on the phone, the column width, which diagrams are shrunk (`.shrunk`), the gantt chart's width, the zoom viewer and a theme switch redrawing. Then a note of hostile labels and directives (`<img>`, `url(…)` styles, `<iframe>`, `<object>`, SVG `<image>`, `<style>`, `onclick`, `javascript:` clicks, `securityLevel`, `imageLabels`, `themeCSS`, `htmlLabels`, `dompurifyConfig`, `url(…)` theme variables): requests containing `leak` counted (none), dialogs (none), the SVG searched. Files written into the throwaway data folder by its container belong to root: copy them through a container |
| 2026-12-17 | Headless browser test of the table of contents shown only with a heading below the first screen (desktop at 1400×900, emulated Pixel 7): a note of three short sections hidden at 900px tall and shown at 300px, a long note with one heading shown with one dash and hidden at 3000px, also while editing (the phone's own scrolling box). Resize with `page.setViewportSize` and wait a moment for the next frame |
| 2026-12-17 | Headless browser test of the table of contents at the top with a mouse (desktop at 1400×900 and 1400×500, emulated Pixel 7): the rail's and the first dash's place against the top bar's bottom and the note's first line, in view mode and while editing (taller top bar), the hover list's box, the rail moving down under the Find bar (Ctrl+F in the editor, then Replace toggled, then Escape); then on the phone, at the top too: in view mode scrolled, the sheet opened by a tap, and while editing with the note's own box scrolled. It found the phone's editor with no table of contents on a long note until a key was typed (the parser had not reached its headings); before and after screenshots, the old place put back with `addStyleTag` |
| 2026-12-17 | ZIP64 download checked outside Markling: a throwaway data folder of 70 001 files (70 history folders of 1000 versions), exported through `exportRoutes` with `?history=1` in the dev container (the scratch folder mounted), then opened with the Pi's own Python (`zipfile`: every name listed, `testzip()` finds no bad CRC) |
| 2026-12-17 | Headless browser test of the history and the bin in the download and the import (emulated Pixel 7): versions and a deleted note made through `/api/note`, the Account page's Include history and Include the bin ticked (the link's address and the `markling-export` cookie read, kept after a reload), the `-full` download saved with `waitForEvent("download")`; then the server stopped, its `history` and `bin` removed and a note changed, restarted, and the download imported with `setInputFiles`: the dialog's two ticked boxes and the conflict, Import, then `/api/history` (the note here kept as `existing` above the imported versions) and `/api/bin` read back |
| 2026-12-17 | Headless browser test of the Storage page (emulated Pixel 7): reached from the Account page's Data row (its total read) and from Settings' History and bin group (Download or import), not from the menu; the page screenshotted whole |
| 2026-12-17 | Headless browser test of palettes and text size (desktop at 1280×860, emulated Pixel 7): each palette picked on the Settings page, then Home in light and dark (`emulateMedia`): `data-palette`, the `markling-palette` cookie, the page background and both `theme-color` values read; the palette read back from `/api/config`. Text size Small, Normal, Large: `data-text-size`, the root's font size and the cookie, kept after a reload. A second context with the session cookie only (a new device) got the palette from the server's answer at its first page, with no text size; no page wider than the screen; no console errors; screenshots looked at |
| 2026-12-17 | Headless browser check of the Settings page's choices in Firefox (desktop, and 412px wide with touch) and Chromium: the Playwright image has Firefox too (`firefox.launch()`, the same script). Each select's width against its text's (a hidden span with the select's font) and padding: "Slate (default)" and "Custom address…" were held at the 11rem cap with the arrow over their end; at 13rem both take their natural width; a select screenshotted |
| 2026-12-17 | Monaspace Neon, Xenon and Krypton (four static WOFF2 files each) fetched from the `v1.400` tag with `curl` (the GitHub API lists each file's git hash; no `gh` on the Pi) and checked with `git hash-object`: all twelve match |
| 2026-12-17 | Headless browser test of the font choice (desktop at 1280×860, Firefox at 412px with touch): each font picked on the Settings page, `data-font`, the cookie and the faces loaded (`document.fonts`, status `loaded`) read, the editor's font read, Home screenshotted in each (the same line breaks); config.yaml read back (`palette` and `font` under one `appearance:`). Font files requested counted in fresh contexts: with the `markling-font` cookie only that font's, without it (a new device) Argon's too until the server's first answer. Count requests in a context of their own: requests still on their way from an earlier load are reported after it. A new Firefox device got the font from the server; no console errors |
| 2026-12-17 | Headless browser check of the folded footer (desktop at 1100×800, deviceScaleFactor 2; emulated Pixel 7): the `markling-footer` cookie set to `folded` before loading a note; the vertical middles of the chevron, each field's icon and its text (a `Range` over the value's text) read with `getBoundingClientRect`, before and after; the footer's height unchanged; screenshotted |
| 2026-12-17 | Headless browser test of numbered lists split and joined with the real keys (desktop at 1100×800): a note written through `/api/note`, opened with `e`, the cursor placed with Ctrl+Home, ↓, Home and → (CodeMirror's Home goes to the end of the indentation on an indented line), then Backspace, Delete, Enter, Ctrl+Z; the text read from the `.cm-line` elements. Joins already renumbered, splits did not; after the fix: Enter twice, Enter at an item's start, Enter before a nested item's number, Undo, and a split joined again |
| 2026-12-17 | Headless browser test of images never above 100% (desktop at 1100×900, emulated Pixel 7): test PNGs (120×80, 2400×600) written with Python's `zlib` and `struct` into the throwaway notes folder before starting it, an SVG, and a note embedding them with widths (`|400`, `|400x300`, one in a link, `|300` on the large one); scrolled through so the lazy images load, then each image's own width, `width` attribute and drawn width read; the viewer still zooming a capped image to 225% |
| 2026-12-17 | Headless browser test of the date and number formats (desktop at 1100×900, emulated Pixel 7, both with `locale: "it-IT"` and `timezoneId`): a throwaway Markling with `appearance.dates: local` and `numbers: local` in its config.yaml, then with none; the footer's Changed text, the `markling-dates`/`markling-numbers` cookies (set after the first answer, absent at the defaults), the Settings page's choices (each select's options read, the Appearance group screenshotted: forms written in the choices were cut off on the phone, so they moved to the explanation), the Storage and Account pages' text, no page wider than the screen, no console errors |
| 2026-12-17 | Headless browser walk in the pseudo-language (desktop at 1200×900, emulated Pixel 7): a throwaway Markling with `appearance.language: qps-ploc` and the journal on; Home, the menu, Settings, Account, Storage, Templates, Attachments, Bin, search (empty and `is:open`), the calendar, notes with widgets and a list block, then Help (every section opened), New note, the rename dialog and the editor. A script collects the text nodes and `aria-label`, `title` and `placeholder` values outside note content and lists those without ⟦: what remained were note content, paths, template and font names, map services, device names and dates in the locale, after ", entry" on calendar days and "bytes" in sizes were moved to the catalog. No page wider than the screen, no console errors; the phone's Settings page screenshotted whole: longer labels wrap, selects cut long choices at their usual width |
| 2026-12-17 | Headless browser check of the Font select in Chromium and Firefox (desktop at 1100×900): on the Settings page, `document.fonts.check` for each Monaspace font and the loaded faces listed, the font requests counted (each font's Regular once), each option's and the select's computed `font-family`, Xenon chosen and the select screenshotted (slab serifs), then Argon back |
| 2026-12-18 | Headless browser check of the Italian interface (`appearance.language: it`, local dates and numbers; emulated Pixel 7 and desktop at 1200×900): Home, a note and its footer, the menu, Settings (whole page), the calendar, the Bin, the editor with its toolbar; `<html lang>` read, no page wider than the screen, no console errors. Each Settings select's `scrollWidth` against its `clientWidth`: "Ardesia (predefinita)" cut at 13rem on the desktop, fixed with `min(17rem, 50vw)`; still cut on the phone |
| 2026-12-18 | Dependencies checked: `bun audit` finds no vulnerabilities in 179 packages, Bun 1.4.5 is current and fixes its published advisories; updated `@modelcontextprotocol/server` and `client` 2.5.0 to 2.6.0 and TypeScript 7.0.2 to 7.1.2 (`@babel/runtime` 7.29.20 with them); typecheck, tests and an image build pass |
| 2026-12-18 | Headless browser test of widget columns, pinning the table of contents, heading suggestions and tall images (desktop at 1400×900 and 1920×900, 412px wide): a note with `columns=3`, `columns=1`, none and a `tags columns=2`, each list's `gridTemplateColumns` read (none on the phone); a 400×1600 and a 1600×400 PNG written with Python's `zlib`, each image's drawn size, `max-width` and its Zoom holder's width read (the holder stayed wider than a narrowed image with a width written, fixed); the pin offered at 1920 and not at 1400, pinned (`markling-toc` cookie, the list's place against the column's right edge, the section marked while scrolling, a heading chosen), the window narrowed and widened, a reload, then Edit; in the editor `[[#Sec` and `[[Markdown showcase#` typed key by key and the suggestions listed and chosen |
| 2026-12-18 | Headless browser test of inline formatting in list blocks (700×600, light and dark, deviceScaleFactor 2): a list with bold, italic, code, highlight and struck items, ticked and open, and a line of link, tag and HTML syntax; each item's `innerHTML` and `aria-label` read (marks drawn, the rest escaped as text, labels without marks), an item edited in place (the field shows the text as written), one added, the note read back through `/api/note`; screenshots looked at |
| 2026-12-18 | Headless browser check of the due dot (412×800, light and dark, Paper palette): an overdue task, then the menu button dot's `::after` background and a pixel of the favicon (its `data:` URL drawn on a canvas) compared: the same red everywhere |
| 2026-12-18 | Headless browser check of the table of contents with a `#` title (desktop at 1400×700): a note with `#`, `##`, `###`, `####` and `##` sections; each link's text, depth and indent and each dash's width read (title at the outer level, a fourth depth of 3px and 6ch), the hover list screenshotted, the title chosen after scrolling down (back at the top) |
| 2026-12-18 | Headless browser test of the history page (412×900, deviceScaleFactor 2): three versions made with `PUT /api/note` (a new `edit` id each); the rows' links (the latest to the note), a version's Older and The note now, Changes forward and flipped (the diff's lines read), ← keeping Changes shown, the ends disabled, The note now and the latest row opening the note; screenshot looked at, no console errors |
| 2026-12-18 | Headless browser check of the Tags widget with nested tags (emulated Pixel 7; desktop at 1400×1000 and 900×1000): a note with tags nested two deep under several parents, one widget without `columns` and one with `columns=2`; screenshots before and after looked at (short names side by side, the columns balanced and each tag kept whole in one), a nested link hovered, its `aria-label` read back with the whole tag. The throwaway data folder gets its extra note before the server starts, or the index misses it until a restart |
| 2026-12-19 | Dependencies checked: `bun audit` finds no vulnerabilities in 180 packages; Bun 1.5.0 is out (2026-12-18), with no advisory against 1.4.5: updated to Bun 1.5 in `compose.yaml`, the Dockerfile and README, markdown-it 15.1.0 to 15.1.1 and `@types/bun` to 1.5.0; Debian trixie-slim is current; typecheck, tests and an image build pass |
| 2026-12-19 | Headless browser check of the French interface (`appearance.language: fr`, local dates and numbers, journal and math on; emulated Pixel 7 and desktop at 1200×900, `locale: "fr-FR"`): the home note created from Create the home note, Settings (whole page), the calendar (`Décembre 2026`), search `is:open`, the Bin, Account, Storage, a note with widgets and the editor with its toolbar, Help; `<html lang>` read (`fr`), no page wider than the screen, no console errors. Settings selects cut on the phone ("Ardoise (par déf…"), as in Italian |
| 2026-12-19 | Headless browser check of the Spanish interface (`appearance.language: es`, local dates and numbers, journal and math on; emulated Pixel 7 and desktop at 1200×900, `locale: "es-ES"`): the home note created from Crear la nota de inicio, Settings (whole page), the calendar (`Diciembre de 2026`), search `is:open`, the Bin, Account, Storage, Attachments, a note with widgets and the editor, Help; `<html lang>` read (`es`), no page wider than the screen, no console errors besides the expected 404 for the home note before it was created. Settings selects cut on the phone ("Pizarra (predete…"), as in French and Italian |
| 2026-12-19 | Headless browser check of the German interface (`appearance.language: de`, local dates and numbers, journal and math on; emulated Pixel 7 and desktop at 1200×900, `locale: "de-DE"`): the home note created from Startnotiz erstellen, Settings (whole page), the calendar (`Dezember 2026`), search `is:open`, the Bin, Account, Storage, Attachments, a note with widgets and the editor, Help; `<html lang>` read (`de`), no page wider than the screen, no console errors besides the expected 404 for the home note before it was created. Settings selects cut on the phone ("Schiefer (Standa…"), as in the other languages |
| 2026-12-19 | Headless browser check of Settings' selects under their explanations on a phone (`appearance.language: fr`; emulated Pixel 7, 800×1000 and 1200×900): each select's width, whether its text is cut (`scrollWidth` against `clientWidth`) and whether it sits below or beside the row's text: below and full width (380px) on the phone, none cut; beside on the tablet and desktop, as before; no page wider than the screen, no errors; phone screenshot looked at |
