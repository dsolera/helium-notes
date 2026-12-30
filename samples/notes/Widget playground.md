# Widget playground

A place to try query widgets. Each ```query block shows the results of its search. Change the settings with Edit, then press Done to see the result.

Settings on the opening line: `title="…"` (a heading for the widget, one level below the heading above it; without it, no title), `limit=` (1–100), `show=notes|tasks|files`, `sort=relevance|name|modified`, `open=top|line` (where a row opens its note: at the top, or at the line found), `changed=yes|no` (whether a note's row says when it last changed; without it, only with `sort=modified`).

## Some tasks to tick

* [ ] Overdue on purpose [due: 2026-11-20] #playground
* [ ] Due today [due: 2026-11-25] #playground
* [ ] Due tomorrow [due: 2026-11-26] #playground
* [ ] Due next week [due: 2026-12-02] #playground
* [ ] No due date #playground
* [x] Already done [due: 2026-11-24] #playground

## Todo

```query
is:open
```

## Due within a week

```query show=tasks
is:open due<=today+7
```

## This note's tasks, done ones too

`in:this` is the note the widget is in. With `open=line`, a row goes to its task.

```query limit=20 open=line
is:task in:this
```

## Notes with a tag

Put the tag inside the block: it finds every note with that tag, including tags nested under it (`#recipe/pasta`). `show=notes` leaves out tasks and files, and `sort=name` lists the notes from A to Z.

```query title="Recipes" show=notes sort=name
#recipe
```

Two tags: notes that have both. A `-` leaves a tag out.

```query title="Garden notes that are projects" show=notes sort=name
#garden #project
```

```query title="Garden notes, except projects" show=notes sort=name
#garden -#project
```

## Journal, latest first

```query sort=modified limit=5
#journal
```

## Words: notes and files

```query limit=5
garden
```

## Where a row opens its note

A row opens its note at the top. With `open=line`, it opens at the line the search found, highlighted: here the line where "seedlings" is written.

```query title="Opens at the top" show=notes limit=3
seedlings
```

```query title="Opens at the line" show=notes limit=3 open=line
seedlings
```

## Mistakes show as errors

```query colour=red
#garden
```

## Latest notes, any kind

```query sort=modified limit=10
is:note
```

## Notes by name, with when they changed

```query sort=name limit=5 changed=yes
is:note
```

## Tags

```tags limit=10
```

## One tag and the ones nested under it, by name

```tags sort=name
#garden
```

## Some tags, leaving one out

```tags sort=name
#garden #work -#garden/fruit
```

## Every tag but the journal's

```tags
-#journal
```
