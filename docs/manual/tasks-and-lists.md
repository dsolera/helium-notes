# Tasks and lists

[Manual](../../README.md) · [Setup and configuration](../../README.md)

## Tasks and due dates

A list item starting with `[ ]` is a task (`* [ ] Order seeds`, also in numbered lists). Tick it in view mode or in a widget, without opening the editor. In a widget it stays a few seconds after ticking, even where it no longer matches (a Todo widget), so a slip can be unticked.

Two more states are written in the editor, the same as in Obsidian: `[/]` in progress (partly done), drawn half filled, still an open task in searches, the Todo widget and the Due counts; and `[-]` cancelled, drawn grey and struck through, neither open nor done. Typing `[` after a list marker offers the four boxes. Ticking a task in progress makes it done; unticking a cancelled one opens it again. `is:doing` and `is:cancelled` find them. `[due: 2026-12-15]` on its line gives it a due date, shown in colour outside the editor by how soon it is: overdue, today, tomorrow, within a week. While editing, typing `[due: ` (or the toolbar's **due**, or tapping a due date) offers dates: today, tomorrow, the next two working days, in a week, in a month, or **Pick a date…** for the device's calendar. `[repeat: ` does the same with daily, weekly, monthly, yearly, weekdays, and **Custom…**, a dialog for every N days, weeks, months or years, or chosen days of the week. A note can have a due date of its own too.

Dates are written year first, `2026-12-15` or `2026/12/15`, optionally with a time (`2026-12-15 14:30`; `9:00` is the same as `09:00`); both forms are the same date everywhere. Day or month first (`15/12/2026`) is plain text, since `03/04/2026` would be a guess.

Ticking a task that has a due date on its line adds the day it was done: `* [x] Pay the bill [due: 2026-11-28] [done: 2026-12-02]`. When the due date has a time, so does this one, to the minute: `[due: 2026-11-28 14:30] [done: 2026-12-02 09:05]`. Unticking it removes `[done: …]` again. It is an ordinary attribute, so `done:today` or `done>=today-7` finds what was done lately. Typing `[x]` in the editor adds nothing.

A task that comes back has a `repeat` beside its due date. Ticking it adds the next one under it, open and due on the next date, and the ticked one stays as a record:

```markdown
* [x] Pay the rent [due: 2026-12-01] [repeat: monthly] [done: 2026-12-02]
* [ ] Pay the rent [due: 2027-01-01] [repeat: monthly]
```

The values: `daily`, `weekly`, `monthly`, `yearly`; `every 3 days` (or weeks, months, years); `weekdays` (Monday to Friday); a day of the week, or several (`monday, thursday`). The next date counts from the due date, not from the day it was ticked, and a time (`16:00`) is kept. Monthly on the 31st falls on the last day of shorter months. A task ticked late gets its next date after today, not a row of overdue ones. A value Helium Notes does not understand is a plain attribute. The next one goes after the task's own sub-items, which it does not copy. Typing `[x]` in the editor adds nothing, as for the done date. In task lists (the search page and widgets), an open repeating task shows how it repeats after its due date: `due 2026-12-01 · monthly`.

**Shopping lists** are checklists: see [Lists](#lists).

Open tasks that are overdue or due today put a dot on the menu button: red when any is overdue, amber when they are only due today. A task with a time is overdue from that minute on, one without from the next day; an open page follows by itself. **Due**, at the top of the menu, shows both counts and opens those tasks (`is:open due<=` today's date). The same dot is drawn on the tab's icon, so it shows in pinned tabs too. Their number also shows before the page title, `(3) Home`, and on the installed app's icon in browsers that support it (Chrome and Edge on a computer, Safari on iPhone; Chrome on Android and Firefox do not). "Today" is the device's date, as for the colours of due dates; a note's own `[due: …]` is not counted.

**Notifications.** Over HTTPS, a device can also get a notification once a day while tasks are overdue or due today: "1 overdue, 3 due today", with the first three tasks; tapping it opens them. Turn it on in **Settings** → Notifications → This device, on each device that should get it (on an iPhone or iPad, first add Helium Notes to the Home Screen and open it from there). It is sent at 08:00 in `TZ`, on the server's date; set another time, or turn it off, in the same group (Daily notification), or in `/data/config.yaml`:

```yaml
notifications:
  time: "07:30"
  remind: 10
```

**Reminders.** A task with a time, `* [ ] Call the plumber [due: 2026-12-15 14:30]`, gets a notification of its own at that time, on the same devices: the task as its title, "Due at 14:30, in Home" under it; tapping it opens its note at the task. Set them some minutes earlier in the same group (Reminders, Before), or with `remind` above (`remind: 10`, ten minutes before; `0`, the default, at the time; `off` for none). A task ticked or moved to another time before then is not reminded of, and one written with a time already passed is not either. More than three tasks at once come as one notification. A server that was down sends those it missed when it starts, if they are less than an hour late; a phone that was off gets them for an hour.

**Send now**, in the same group, sends today's notification at once to every device that has it on, even with nothing due, to try it. Notifications go through the push service of the device's browser (Google for Chrome, Apple for Safari, Mozilla for Firefox), encrypted for the device, so the container needs to reach the internet; nothing comes in. The development server, over plain HTTP, cannot turn them on. On Android, install Helium Notes from Chrome (or Edge, Samsung Internet) for a tap to open the app: Firefox's notifications belong to Firefox, so tapping one brings Firefox to the front, not the installed app, which has gone to the tasks meanwhile and shows them when opened.

## Lists

A checklist is a list you use without opening the editor, such as a shopping list: tick and untick items, add, edit and remove them, right in the note. It is an ordinary bulleted list under a heading marked `[list: checklist]`, so other editors show it, and tick it, as the task list it is:

```markdown
## Groceries [list: checklist]

* [ ] Milk
* [x] Bread
* [ ] Flour, for the [[Pizza]]
  * [ ] wholemeal, if there is any
```

* **The marker** goes at the end of the heading above the list, or alone on a line above it when there is no heading. View mode does not show it. It covers the bulleted lists that come right after it, up to the next text, heading or other block: a blank line between two items does not end it. With no list yet, the note has just the field to add the first item.
* **The Checklist button** in the editor's toolbar (after Widget on a phone, after Numbered list on a computer) writes it: on a heading or in a list it marks that list, and in a checklist it takes the marker away; elsewhere it starts a new one. After `[list:`, the editor suggests `checklist`, and after a comma its options.
* **Items are Markdown** like the rest of the note, with links, tags, icons, images and sub-items, **but tasks only with a due date**: a search finds the words of the others in the note, but the Todo widget, `is:open` and the Due dot leave them out. Take the marker away and every item is a task. `has:list` finds the notes with a checklist.
* **Tap an item's box** to tick it (only the box ticks, so a tap elsewhere on the row is never a mistake): it moves under the open ones at once, struck through. Untick it and it goes back to its place, since the list keeps the order you wrote: write it in the order of the shop's aisles and reuse it each week.
* **Due dates and repeats** work as in any task ([Tasks](#tasks-and-due-dates)): `* [ ] Water the ferns [due: 2026-12-30] [repeat: weekly]` is in the Todo widget, the Due dot and the notifications; ticking it, in the list or in a widget, adds `[done: …]` and the next occurrence under it. They can be typed in the add field too. **Untick all** leaves the ticked occurrences of what repeats as they are, as the next is in the list already.
* **In progress and cancelled** items, `* [/]` and `* [-]`, are drawn as such, half filled among the open ones and grey among the ticked ones. They are written in the editor; tapping the box finishes the first and opens the second again.
* **Sub-items** and further text stay under their item, and move, go and come back with it. A sub-item's box ticks where it is; other changes to them are made in the editor.
* **Tap an item's text** to change it: its first line becomes a field in its place, with its Markdown. Enter, or tapping elsewhere, saves it; Escape leaves it as it was. A link opens when tapped: to edit an item with one, tap beside it.
* **Drag an item** to put it elsewhere in its group: on a phone, press and hold it until it lifts, then move it (near the top or bottom of the screen the page scrolls along); with a mouse, just drag it (a click still edits); with a keyboard, Alt+↑ and Alt+↓ on its checkbox. Its lines move in the note, so a ticked item you moved goes back near its new neighbours when unticked. Not with `by name`.
* **×** at the end of a row removes the item; the message at the bottom has **Undo**, which puts it back where it was.
* **The field under the open items** adds an item (Enter, or +) at the end of the list, written like its last item. The field stays ready, keyboard open, for the next one. An item already on the list (in any case) is unticked instead, so it keeps its place.
* Ticked items come under the field, and at their end two small links: **Remove ticked** (with Undo) for the end of the shopping trip, and **Untick all**, sub-items included, to start again with the same list. When the ticked items are folded, they are inside the fold.
* **Options** go in the marker, after a comma, such as `[list: checklist, by name, no adding]`: `show done` (ticked items always shown) or `hide done` (only counted), rather than folded under their count, **2 done**, once there are two; `fold done 5` (folded once there are five, or any other number from 1); `by name` (each group by name rather than as written); `no adding` (no field).
* Each change is saved by itself, on the note as it is then, so the same list used on two phones in the shop never conflicts: an item ticked on one shows on the other the next time it loads the note. A change to an item removed meanwhile changes nothing. **Remove ticked** and **Untick all** act on the ticked items you see, so one ticked on the other phone meanwhile stays ticked. A shopping trip of changes makes one version in the note's history.
* **Saved or not:** while a change is being saved, the Edit button in the top bar has a dot, as Done has while editing; once everything is saved, a small tick for a moment. Offline, the dot stays until the changes are sent.
* **Offline**, in the shop with no signal, a list in one of the notes kept on the device works as usual. Each change is kept on the device and sent once the server can be reached again; meanwhile the list says how many are waiting ("2 changes waiting to be sent"). A change sent twice (a weak connection that lost the answer) is made once. If a change could not be made because its item was changed or removed elsewhere meanwhile, a banner says which, until you tap OK. Logging out with changes waiting asks first: they would be lost.
* A list works this way only at the top level of a note, not inside a quote or a list item, where the marker is an attribute like any other.
* An agent can change lists too, with MCP's `edit_list` (docs/mcp.md).

The sample notes have one, [Shopping list](../../samples/notes/Shopping%20list.md), with a list per aisle.
