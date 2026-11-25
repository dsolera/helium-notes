# Development environment

How the Markling development environment is set up. Steps are recorded as they are done, so the environment can be rebuilt from this file.

## Overview

- **Host:** Windows 11 Pro. Nothing is installed on it for development.
- **Dev VM:** Ubuntu 26.04 LTS (desktop) in VirtualBox. All development happens inside it: the clone of the repository, GitHub access, Docker, the dev server, image builds and the Claude desktop app.
- **Network:** the VM is bridged to the home network, so a phone on the same Wi-Fi can open the dev server. The dev environment is never exposed to the internet.
- **Staging:** HTTPS features (PWA, service worker, offline) are tested on a staging container on the NAS.

```
Ubuntu VM (Claude Desktop, git, Docker) ── docker compose ──▶ http://<vm-ip>:3000
        │                                                          ▲
        │                                                phone on home Wi-Fi
        └── scripts/build-image.sh ──▶ image ──▶ NAS staging (HTTPS)
```

## 1. Virtual machine

Hyper-V was tried first but works poorly with Ubuntu 26.04 LTS, so VirtualBox is used instead.

- [x] Create the VM in VirtualBox with Ubuntu 26.04 LTS.
- [ ] Size it for a desktop session plus containers: at least 2 vCPU (4 is better), 8 GB RAM, 40 GB disk, and 128 MB video memory (*Settings → Display*).
- [x] Set the network to a bridged adapter: *Settings → Network → Adapter 1 → Attached to: Bridged Adapter*, choosing the host's active network card (Wi-Fi or Ethernet).
- [ ] Give the VM a fixed address (a DHCP reservation in the router is easiest), so the dev URL and the SSH connection don't change.

- [ ] Turn off the Windows hypervisor, so VirtualBox uses the CPU's virtualization directly instead of running on top of Hyper-V (a green turtle icon in the VM's status bar means it is running on top of Hyper-V):
  1. In *Windows Features*, uncheck *Hyper-V*, *Virtual Machine Platform* and *Windows Hypervisor Platform*.
  2. In an administrator PowerShell: `bcdedit /set hypervisorlaunchtype off`
  3. Reboot, then check that the VM's status bar shows a blue "V" instead of the turtle.

  This also disables WSL 2, Docker Desktop, Windows Sandbox and *Memory integrity* (Core isolation). To undo it, re-enable the features and run `bcdedit /set hypervisorlaunchtype auto`.

## 2. Base packages

- [x] git and tmux:
  ```bash
  sudo apt update
  sudo apt install -y git tmux
  ```
- [x] SSH server:
  ```bash
  sudo apt install -y openssh-server
  ```

## 3. Docker

- [ ] Install Docker Engine and the Compose plugin:
  ```bash
  curl -fsSL https://get.docker.com | sudo sh
  ```
  If the script doesn't support Ubuntu 26.04 yet, use Ubuntu's own packages instead:
  ```bash
  sudo apt install -y docker.io docker-compose-v2
  ```
- [ ] Allow the user to run Docker without `sudo`, then log out and back in:
  ```bash
  sudo usermod -aG docker $USER
  ```
- [ ] Check:
  ```bash
  docker run --rm hello-world
  docker compose version
  ```

## 4. SSH access from Windows (optional)

Not needed for daily work, which happens inside the VM. Useful for copying files or running commands from Windows. Windows includes an SSH client, so nothing needs installing there.

- [ ] Create a key on Windows (PowerShell), if there isn't one already:
  ```powershell
  ssh-keygen -t ed25519
  ```
- [ ] Copy the public key to the VM:
  ```powershell
  type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh <user>@<vm-ip> "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
  ```
- [ ] Check that `ssh <user>@<vm-ip>` logs in without a password.

## 5. Claude Desktop

Claude Desktop for Linux (beta) includes Claude Code in its Code tab, so the CLI and Node are not needed. See Anthropic's [Claude Desktop on Linux](https://code.claude.com/docs/en/desktop-linux) page for the current steps.

- [ ] Add Anthropic's apt repository and install the app:
  ```bash
  sudo curl -fsSLo /usr/share/keyrings/claude-desktop-archive-keyring.asc https://downloads.claude.ai/claude-desktop/key.asc
  echo "deb [signed-by=/usr/share/keyrings/claude-desktop-archive-keyring.asc] https://downloads.claude.ai/claude-desktop/apt/stable stable main" | sudo tee /etc/apt/sources.list.d/claude-desktop.list
  sudo apt update && sudo apt install claude-desktop
  ```
- [ ] Launch Claude from the applications menu (or `claude-desktop`) and sign in.
- [ ] Open the **Code** tab and start a session on the repository folder.

The app doesn't update itself on Linux: updates arrive with `sudo apt update && sudo apt upgrade`.

## 6. Repository

- [ ] Clone the repository:
  ```bash
  git clone https://github.com/dsolera/markling-notes.git
  ```
- [ ] Set up GitHub authentication for pushing (an SSH key added to GitHub, or a personal access token).
- [ ] Set the commit identity:
  ```bash
  git config --global user.name "<name>"
  git config --global user.email "<email>"
  ```

## 7. First run

- [ ] Start the dev server: `docker compose up`. The first run creates `bun.lock`; commit it so image builds are reproducible.
- [ ] Open `http://<vm-ip>:3000` from a computer and from the phone. The page should show "Server status: ok (version dev)".
- [ ] Build the image: `scripts/build-image.sh`.
- [ ] Run the image once locally:
  ```bash
  docker run --rm -p 3001:3000 -v "$PWD/data:/data" -e PUID=$(id -u) -e PGID=$(id -g) markling:latest
  ```
  and open `http://<vm-ip>:3001`.

## Log

| Date | Step |
|---|---|
| 2026-11-25 | Chose VirtualBox over Hyper-V; created the Ubuntu 26.04 LTS VM |
| 2026-11-25 | Installed git and tmux |
| 2026-11-25 | Installed openssh-server |
| 2026-11-25 | Set the VM network to a bridged adapter |
| 2026-11-25 | VirtualBox showed the green turtle (running on top of Hyper-V); started turning off Hyper-V on the Windows host |
| 2026-11-25 | Decided to work entirely inside the VM with Claude Desktop for Linux, instead of driving the VM from Windows over SSH |
