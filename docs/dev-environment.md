# Development environment

How the Markling development environment is set up. Steps are recorded as they are done, so the environment can be rebuilt from this file.

## Overview

- **Host:** Windows 11 Pro. Nothing is installed on it for development.
- **Dev VM:** Ubuntu 26.04 LTS (desktop) in VirtualBox. All development happens inside it: the clone of the repository, GitHub access, Docker, the dev server, image builds and the Claude desktop app.
- **Raspberry Pi 4 (alternative):** a headless Pi 4 can do everything the VM does, the amd64 image build included (see [step 9](#9-raspberry-pi-4-headless-alternative-to-the-vm)).
- **Network:** the VM has two adapters. NAT carries internet traffic (bridging over Wi-Fi was too slow for downloads), and a bridged adapter puts the VM on the home network so a phone on the same Wi-Fi can open the dev server. The dev environment is never exposed to the internet.
- **Staging:** HTTPS features (PWA, service worker, offline) are tested on a staging container on the NAS.

```
Ubuntu VM (Claude Desktop, git, Docker) ── docker compose ──▶ http://<vm-ip>:3000
        │                                                          ▲
        │                                                phone on home Wi-Fi
        └── scripts/build-image.sh ──▶ image ──▶ NAS staging (HTTPS)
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

## 9. Raspberry Pi 4 (headless, alternative to the VM)

The VM can be replaced, or joined, by a Raspberry Pi 4 with no desktop. It runs everything the VM does: the dev server, typecheck, tests and the amd64 image build. The image builds without emulation: the Dockerfile's build stage runs on the Pi's own platform (arm64) and `bun build --target` cross-compiles the amd64 executable, and the amd64 runtime stage runs no commands. `scripts/build-image.sh --platform arm64` (and the same for `scripts/copy-image.sh`) builds an ARM image instead, on the Pi or on the VM. Expect builds and typecheck to be slower than on the VM.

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

### Claude Code CLI on the Pi

With no desktop, Claude Code runs as the CLI on the Pi, inside tmux so it keeps working when the SSH connection drops. One `ssh markling-pi` from Windows then lands straight in the Claude session for the repository, resuming it if it is already running. (Claude Desktop on another computer can also open a Code session on the Pi over SSH instead.) See Anthropic's [Claude Code setup](https://code.claude.com/docs/en/setup) page for the current steps.

- Install with the native installer, under the home folder (no `sudo`, no Node). It updates itself in the background:
  ```bash
  curl -fsSL https://claude.ai/install.sh | bash
  ```
  Open a new shell (or log in again), then check with `claude --version`; `claude doctor` checks the installation.
- Sign in: run `claude` in `~/code/markling-notes` and choose the Claude subscription. With no browser on the Pi, press `c` to copy the sign-in link, open it on Windows, and paste the code it shows back into the terminal. The first start also asks to trust the folder.
- tmux settings that suit Claude Code (mouse scrolling, long history, no delay on Esc):
  ```bash
  cat >> ~/.tmux.conf <<'EOF'
  set -g mouse on
  set -g history-limit 50000
  set -sg escape-time 10
  set -g default-terminal "tmux-256color"
  EOF
  ```
- Fewer permission prompts: let Claude run the project's usual read-only and check commands without asking, in `~/.claude/settings.json` on the Pi (pushing still asks):
  ```bash
  mkdir -p ~/.claude
  cat > ~/.claude/settings.json <<'EOF'
  {
    "permissions": {
      "allow": [
        "Bash(docker compose run --rm markling bun run typecheck)",
        "Bash(docker compose run --rm markling bun test *)",
        "Bash(docker compose run --rm markling bun test)",
        "Bash(docker compose run --rm markling bun outdated)",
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
  `/permissions` in Claude shows the rules and adds more; `Shift+Tab` switches the permission mode during a session.
- Bring Claude's memory for this project from the VM, so the Pi knows the same preferences (pushing, parallel chats). It lives under `~/.claude/projects/`, in a folder named after the repository's path. Run `claude` in the repository on the Pi once first, then on the VM:
  ```bash
  scp -r ~/.claude/projects/-home-dario-code-markling-notes/memory <pi-user>@<pi-ip>:.claude/projects/-home-<pi-user>-code-markling-notes/
  ```
- On Windows, add to `%USERPROFILE%\.ssh\config` one host that opens (or reattaches to) the tmux session running Claude in the repository, and one for a plain shell:
  ```
  Host markling-pi
    HostName <pi-ip>
    User <pi-user>
    RequestTTY yes
    RemoteCommand tmux new -A -s markling -c ~/code/markling-notes "claude --continue || claude; exec bash"

  Host markling-pi-shell
    HostName <pi-ip>
    User <pi-user>
  ```
  `ssh markling-pi` attaches to the session if it exists, or starts it with the last conversation (`--continue`, or a new one if there is none). Leaving Claude drops to a shell in the same window. `Ctrl+b` then `d` detaches and leaves Claude running; closing the terminal does the same. A second tmux window (`Ctrl+b` then `c`) is handy for `docker compose up`.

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
