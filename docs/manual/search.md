# Search and widgets

[Manual](../../README.md) · [Setup and configuration](../../README.md)

Search is the magnifier in the top or bottom bar (or `/`). The search box and the query widgets share one syntax. Every term must match; any term can be negated with `-`. While the search box is empty, the search page offers a few searches to try with a tap, taken from your own notes (a word and a phrase of their names, your two most used tags, a common attribute value) once there are some, with a few using `OR` and parentheses, and links to the Help dialog's Search section, a short version of this list; this is the full one. Tap **Try** to fold them away: this device keeps them folded (or open).

| Term | Finds |
| --- | --- |
| `garden` | notes with a word starting with it, and files by name |
| `"raised beds"` | these words in this order |
| `#garden` | notes with the tag, or a tag under it (`#garden/veg`) |
| `#garden,work` | notes with any of these tags (`#garden,#work` too) |
| `status:active` | notes with the attribute `[status: active]` |
| `with:"Anna B"` | an attribute value with spaces, in quotes |
| `servings>2`, `due<=today+7` | compare with `<` `<=` `>` `>=`: as dates (`today`, `tomorrow`, `yesterday`, `today+7`), numbers or text |
| `changed>today-7`, `changed:today`, `changed<2026-01-01` | notes, and the tasks in them, whose file last changed after, on or before a date: the dates as above, or `2026-12-15 14:30` for a minute. From the file's modification time, so edits made elsewhere count; it takes the place of an attribute called `changed`, which cannot then be searched |
| `has:due` | notes with the attribute, whatever its value |
| `near:here`, `near:45.4642,9.19,500m` | notes and tasks with a `[location: …]` within a kilometre, or the distance given (`500m`, `2km`), of this device (asked from the browser, over HTTPS only) or of a place |
| `is:task`, `is:open`, `is:done` | tasks instead of notes: all, open (by due date, in progress too) or completed |
| `is:doing`, `is:cancelled` | tasks in progress (`[/]`) or cancelled (`[-]`) |
| `is:note` | every note; `-is:note` every file |
| `is:broken` | notes with a link or image whose target is gone |
| `is:unresolved` | notes with a `[[link]]` to a note that does not exist yet |
| `is:tagged` | notes with at least one tag; `-is:tagged` the notes without one |
| `links-to:"Garden plan"`, `links-to:report.pdf` | notes that link to that note or attachment, each with the line of its link. Named as in a `[[link]]`: by name, or by path when names repeat (`links-to:"Projects/Garden plan"`). In a query widget, or a link to a search (`[[?links-to:this]]`), `links-to:this` is the note it is in. Takes the place of an attribute called `links-to` |
| `linked-from:"Garden plan"` | the notes and files that note links to or shows; `linked-from:this` in a widget. Takes the place of an attribute called `linked-from` |
| `folder:Projects`, `folder:"My stuff"` | notes, files and tasks in the folder or a folder under it (`folder:Projects` also finds `Projects/Garden`); `folder:/` those in the root folder, the top of the notes folder |
| `in:"Garden plan"`, `is:open in:"Garden plan"` | that note alone; with a task term, the tasks in it. Named as in `links-to:`, by name or path. In a query widget, or a link to a search, `in:this` is the note it is in: `is:open in:this` lists this note's open tasks (with `open=line` on the widget, a row goes to its task). Takes the place of an attribute called `in` |
| `-compost`, `-#garden`, `-is:done` | without it; alone, everything else (`-is:done` is every task not done: open, in progress or cancelled) |
| `#garden OR #work`, `status:waiting OR status:blocked` | either term: `OR`, in capitals, joins the terms just beside it |
| `(#garden is:open) OR #work`, `-(#garden is:done)` | the terms in parentheses, all of them, as one term: on one side of an `OR`, or left out together |

Terms combine: `is:open #garden due<today` lists the tasks of the notes tagged `#garden` that were due before today (one due earlier today is not among them, though shown as overdue).

While you type a search, in the search box or the Widget dialog, a list under it suggests the term you are writing: `is:` and what it selects, `has:`, `changed:`, `folder:` and your folders, `near:here`, `in:`, `links-to:` and `linked-from:` with your notes (and `this` in the Widget dialog), your tags after `#`, your attribute names and their most common values (`status:` → `status:active`), dates after `due`, `done` and `changed`, and `OR` after a term. Tap one, or choose it with the arrow keys and press Enter or Tab; Escape closes the list. After a plain word nothing is chosen until you use the arrows, so Enter still searches. Ctrl+Space shows the suggestions anywhere.

`OR` binds tighter than the space between terms, so the other terms still apply to both sides: `is:open #garden OR #work due<today` is the overdue tasks of the notes tagged `#garden` or `#work`, and `#a OR #b OR #c` any of the three. To put several terms on one side, use parentheses: `(#garden is:open) OR (#work due<today)` is the open garden tasks and the overdue work ones. Parentheses can nest; a `(` with no `)` to close it is part of a word. Lowercase `or`, and `"OR"` in quotes, are searched as words. A search finds notes and files or tasks, so `is:note` cannot be on one side of an `OR` with `is:open` (or another task term) on the other: the search says so. Elsewhere a task term inside an `OR` makes the search one of tasks: `#garden OR is:open` is the open tasks and every task of the notes tagged `#garden`. Files are found by their name and folder only, so `hills OR #garden` finds the files named with "hills", and `#garden OR #work` none. In a query widget, an `OR` can start a line of its own, since the lines are joined by spaces.

A widget is a fenced code block in a note, shown in view mode and readable as code in other editors:

````markdown
```query title="This week" show=tasks limit=5
is:open due<=today+7
```

```tags sort=name
#garden #work -#garden/archive
```
````

* `query` shows a search's results. Settings on its first line: `title="…"`, `limit=10` (1 to 100), `show=notes|tasks|files` (one group only), `sort=relevance|name|modified`, `open=top|line` (a row opens its note at the top, the default, or at the line found: the task, the matching words), `changed=yes|no` (whether a note's row says when it last changed, "2 hours ago"; by default only with `sort=modified`), `group=note` (tasks under a heading for each note they are in, in the order the first of each was found, instead of one list with the note under each task), `columns=1|2|3|4|5|6` (rows side by side on a computer, 2 by default; fewer when the window is too narrow for them, and one on a phone). The note the widget sits in is not listed among its notes; when it is the only one found, the widget says "Only this note matches".
* Widgets look like the rest of the note, without a frame. A widget has a title only when `title="…"` is set: a heading one level below the heading the widget sits under (`h2` under the note's `#` title or with no heading above), linking to the widget's search. For another level, leave out `title` and write a heading above the block.
* `tags` lists the tags with their number of notes, nested tags under their parent, by the rest of their name (`/veg` under `#garden`), side by side as far as the line allows. On a computer the tags are in columns read down, then across, each tag with its nested ones in one column. Settings: `title="…"`, `limit=20`, `sort=count|name`, `columns=1|2|3|4|5|6` (on a computer, fewer when they do not fit; without it, as many columns as fit). Inside the block, zero or more tags, separated by spaces or lines: `#garden` shows only that tag and the ones under it (with several, any of them), `-#garden/archive` leaves that tag and the ones under it out, even inside an included one. Empty, every tag. Tags past the limit are behind **Show all 35 tags**, under the list; **Show less** folds them again. Numbers stay as counted: a parent still counts the notes of a child left out. The title, when set, opens the search for the notes with those tags: `#garden,work -#garden/archive`, or `is:tagged` for every tag.
* While editing, a letter after an opening fence (```` ```q ````, ```` ```t ````, ```` ```m ````) offers `query`, `tags` and `map`, and closes the block when it is not closed yet; a bare ```` ``` ```` offers nothing, so plain code blocks are left alone. On a widget's first line, a space offers the settings not yet written, with what they do, and `=` the values of one that has a list of them; a value already whole offers nothing, so Enter ends the line. Ctrl+Space, or a tap on a value, offers them anywhere on that line. A setting the widget would refuse is underlined, with the reason after it, once the cursor leaves the line.
* **Configure…**, at the end of those lists (Ctrl+Space on the line offers it anywhere), opens the Widget dialog on the block: the kind, the search (or the tags to show and to leave out) and the title. **More options** has the other settings, only those that change something for what the widget shows, and is open when the widget already uses one. A search for tasks (`is:open` and the like) offers where a row opens (the top of its note, or the line found) and grouping the tasks by note; any other search whether to show all results, notes or files, the sort (Best match goes by name when the search has no words), and for notes where a row opens and whether each says when it last changed. Then how many rows, and the columns: side by side on a computer, fewer where they do not fit, always one on a phone. Beside them (on a phone, in the Preview pane, switched at the top, with the number of rows found) is a preview of the widget as the note will show it, drawn again a moment after each change. In the preview tasks cannot be ticked and links do not open. A new, empty query widget can start from one of the Try links under the search: Todo, This week, Pinned or Recently changed. Insert (or Update) writes the block, as one change to undo, leaving out what the widget does anyway; what the first line had that is not a setting, not a valid value, or of no use for that widget is named in the dialog and dropped.
* The **Widget** button of the editor's toolbar (near the end on a phone, scrolled to; after Table on a computer; not in a list or a table) with the cursor in a widget opens the same dialog on it; on an empty line it writes an empty `query` block and opens the dialog on that, so no backticks need typing. Closing the dialog without Insert takes a new block out again.
* A widget whose first line cannot be read shows what is wrong, and **Fix…**: it opens the editor at the block, with the Widget dialog on it.

## Map widget

````markdown
```map title="Places to visit" height=large
#trip
```
````

A `map` block shows places on a map: a pin for each `[location: …]` ([Tags and attributes](writing.md#tags-and-attributes)) in the notes its search finds. The search is written as in a `query` block:

* `in:this`: the places of the note the widget is in, such as a trip with its stops;
* `near:here,10km`: those around you, and only the ones within that distance;
* `is:open #errands`: tasks, each at its own location, or at its note's when it has none;
* nothing: every place in the notes.

Settings on its first line: `title="…"`, `limit=100` (1 to 500 places), `height=small|medium|large` (`medium` without it), `open=line|top` (a place opens its note at its line, the default, or at the top), `columns=1|2|3|4|5|6` (of the list of places under the map, on a computer: 2 without it, fewer where they do not fit, always one on a phone). The Widget dialog has them too, under Map.

Tap a pin for its place, and tap that to go to it. A place in another note goes by the note's title, with its folder, and opens it; a note with several is listed once, with their number, and opens at the first. One in the note you are reading goes by the text of its line (in a table, the whole row; its coordinates when there is nothing else), and the page scrolls to it. **Open in maps**, under it, opens the place as a location in a note does. A tap elsewhere on the map, or Escape, closes it. Pins too close to tell apart are one with their number: a tap zooms in on them, or lists them when they are in the same spot. On a touch screen, one finger scrolls the page as anywhere else and two move and zoom the map; with a mouse, drag it, and zoom with Ctrl and the wheel. **Show all 6 places**, under the map, lists them; **Show less** folds the list again.

**Maps are off until you turn them on**, in Settings → Locations → Map widget, or in `/data/config.yaml`:

```yaml
map-widget:
  enabled: true
```

Until then, the widget lists its places and says so. The reason is privacy: a map's images come from another site, and each device showing a map asks that site for them. It then sees the device's IP address, the address of your Helium Notes, and which area is shown, so roughly where your places are. Names, notes and the exact places are never sent.

The images are OpenStreetMap's unless you choose otherwise under **Map images from**, or with `tiles`: the address your provider gives, with `{z}`, `{x}` and `{y}` where the zoom and the image's place go (`{s}` and `{r}` work too; put an API key in the address itself, which everyone who can log in can then see). `attribution` is the credit shown in the map's corner, which most providers ask for. OpenStreetMap's images are drawn dark in the dark theme; others are shown as they are.

Offline, the widget lists the places it last showed: the map itself needs a connection.
