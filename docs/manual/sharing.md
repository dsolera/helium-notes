# Sharing notes with other people

[Manual](../../README.md) · [Setup and configuration](../../README.md)

## Several people, with shared notes

Helium Notes has one user. For several people, run one container each, with its own data folder, port and password. To share some notes among them, mount one host folder into each container as a folder of its notes, `Shared` for example. This is the way on one server, and the lightest; between Helium Notes instances on different machines, share a folder instead (below, [Shared folders between instances](#shared-folders-between-instances)). Everyone sees it as an ordinary folder: links (`[[Shared/Groceries]]`), search, `folder:Shared`, tasks and attachments work as for any other note.

With Docker, one container per person, each with the second volume:

```sh
docker run -d --name helium-notes-alice --restart unless-stopped \
  -p 3001:3000 \
  -v /path/to/alice:/data \
  -v /path/to/shared:/data/notes/Shared \
  -e PUID=1000 -e PGID=1000 -e TZ=Europe/Rome \
  ghcr.io/dsolera/helium-notes:latest
```

Or with Docker Compose, one service per person:

```yaml
services:
  helium-notes-alice:
    image: ghcr.io/dsolera/helium-notes:latest
    restart: unless-stopped
    environment: { PUID: 1000, PGID: 1000, TZ: Europe/Rome }
    ports: ["3001:3000"]
    volumes:
      - ./alice:/data
      - ./shared:/data/notes/Shared
  helium-notes-bob:
    image: ghcr.io/dsolera/helium-notes:latest
    restart: unless-stopped
    environment: { PUID: 1000, PGID: 1000, TZ: Europe/Rome }
    ports: ["3002:3000"]
    volumes:
      - ./bob:/data
      - ./shared:/data/notes/Shared
```

* **Same owner:** give every container the same `PUID` and `PGID`, or make the shared folder writable by a group they all share, or saves in it fail.
* **First start:** to mount the shared folder, Docker first creates the missing `notes` folder in the person's data folder, as root. Started with `PUID` and `PGID` (as above), the container gives it to that user, and says so in its log. Started with `--user` (`user:` in Compose), it cannot: create `notes` in each data folder before the first start (`mkdir -p /path/to/alice/notes`), or Helium Notes stops and says which folder to fix.
* **Same host:** a change made in one container appears in the others at once, as the kernel tells each one. On a network share (SMB, NFS) it appears at the next re-scan, within 5 minutes.
* **Edits at the same time:** a save based on an older version of a note is refused, as for two devices of one person, and the editor shows the conflict.
* **Moves:** notes and attachments move into and out of the shared folder as between any folders, keeping their modification time. The folder itself cannot be renamed or removed from Helium Notes: emptied, it stays.
* **Links:** in shared notes, link with the folder (`[[Shared/Plan]]`): a bare `[[Plan]]` can find a different note for each person. Renaming a shared note updates the links in the shared notes and in the notes of whoever renamed it; links to it in other people's own notes then show as missing.
* **Backups:** each person's ZIP download includes the shared folder. Restoring one, put its `notes/Shared` aside so an old copy does not replace the shared notes.
* **History and bin are each person's own, so a shared note's history is incomplete.** Each container keeps versions only of the changes made through it, in its own `/data/history`. Someone else's edits show in your history only as one "Changed outside Helium Notes" version, kept the next time you change the note, so their steps in between are not there (they are in their history). A shared note deleted by someone else goes to their bin; in yours it is listed as "Removed outside Helium Notes", from its history, and can be restored from there too. Moving a note into or out of the shared folder takes its history along only for whoever moved it.

## Shared folders between instances

A folder can be kept the same in two Helium Notes instances on different machines (yours on a NAS, someone else's at their home): its notes, attachments and subfolders, changed on either side, with the same rights on both. Each side keeps its own history and bin, and the folder can have a different name on each side (`Family/Garden` here, `Shared/Anna garden` there). On one server, the mounted folder above is lighter.

**Turning it on.** On both sides, **Settings** → Sharing → **Shared folders**, or in `/data/config.yaml` (no restart, the same for Docker Compose and `docker run`):

```yaml
sharing:
  enabled: true
instance:
  name: Davide's notes   # how the other side names this Helium Notes; without it, its address
```

While off, shared folders do not sync and the other side cannot reach this one (`/api/share/v1` does not exist).

**Sharing a folder.** On the **Shared folders** page (Settings → Sharing → Shared folders), **Share a folder…** asks for the folder (made if missing) and your password, and gives an **invitation**: a line starting with `helium-share:`, holding this Helium Notes' address (as you opened it: behind a reverse proxy, the public one), the share's id and a one-time secret. It is also shown as a **QR code**: side by side, the other person scans it instead. Otherwise send the text by a message only the other person reads: whoever accepts it first shares the folder. It works once, for 24 hours; the page lists it as waiting, with Cancel. On the other Helium Notes, **Accept an invitation…** takes it, pasted or with **Scan a QR code** (the camera live over HTTPS; over plain HTTP, or when the camera cannot be opened, a photo of the code), shows who shares what (the name, address, folder, how many notes and files, their size), then asks for a folder there (a new one, or one with notes already, which are merged in at the first sync and reach both sides) and the password. It cannot be a folder that is already shared, nor one inside or around it: the dialog says so as you type. Nothing has to be confirmed on the inviting side.

**Who reaches whom.** The side that accepted runs the syncs, as it has just reached the other side's address: every minute, a few seconds after a change in its folder, and when the other side asks (after a change there, when it can reach the accepting side). So a Helium Notes at home behind a router can share with one on the internet, as long as it is the one that accepts. The accepting side must be able to reach the inviting side's address; plain HTTP works on a LAN, HTTPS through a reverse proxy otherwise.

**What happens to changes.**
* A note or file changed on one side is changed on the other; one deleted goes to the other side's bin. Renaming or moving one in Helium Notes renames it on the other side too, with links to it rewritten there.
* Changed on both sides, a note's changes are **merged by lines**. Where both changed the same lines, the side changed last keeps them, and the other side's whole text is saved next to it as a **conflict copy**, on both sides: `Plan (conflict, Anna, 2026-12-21).md`. A file changed on both sides keeps the newer one, the other as a conflict copy. A note changed on one side and deleted on the other comes back.
* Nothing is overwritten unseen: a change made while a sync runs waits for the next one. History shows the other side's changes as versions named after it (`Anna (sharing)`).
* **Many deletions at once** (10 or more, and over a quarter of the folder: a folder emptied by mistake) wait: both sides' pages say so, with **Allow deletions**. Files from the other side count against `storage.limit`; past it they wait, and notes keep syncing.
* The shared folder is never removed for being empty, and New note and moving a note suggest it even before it has a note. If it disappears (removed outside Helium Notes), syncing stops until it is back, rather than deleting everything on the other side.
* **Links:** by name (`[[Plan]]`) and relative links work on both sides. A link spelling out the folder's own path on one side (`[[Family/Garden/Plan]]`) does not work on the other, where the folder has another name.

**The page.** Each shared folder shows the other side, when it last synced and anything that needs you (Deletions waiting, Not syncing, Ended), with **Sync now** and **Stop sharing**. Stopping, on either side, leaves the folder and its notes on both; the other side is told and shows the share as ended, with Remove; the keys stop working on both at once. One other side per folder, for now.

**Safety.** The two Helium Notes instances call each other with a key made for that one folder, which reaches nothing else; logging in to the app or an access token never works there. Making and accepting an invitation ask for the password. Wrong keys and invitations are rate-limited and logged, as are invitations made and accepted and shares ended. The keys and the record of each sync are in `/data/.auth/sharing.db`, left out of the ZIP download: a restored copy shares nothing, and the folders are shared again from the page.
