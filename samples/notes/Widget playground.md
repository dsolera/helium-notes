# Widget playground

A place to try query widgets. Each ```query block shows the results of its search. Change the settings with Edit, then press Done to see the result.

Settings on the opening line: `title="…"`, `limit=` (1–100), `show=notes|tasks|files`, `sort=relevance|name|modified`, `open=top|line` (where a row opens its note: at the top, or at the line found).

## Some tasks to tick

- [ ] Overdue on purpose [due: 2026-11-20] #playground
- [ ] Due today [due: 2026-11-27] #playground
- [ ] Due next week [due: 2026-12-04] #playground
- [ ] No due date #playground
- [x] Already done [due: 2026-11-25] #playground

## Todo

```query title="Todo"
is:open
```

## Due within a week

```query title="Due soon" show=tasks
is:open due<=today+7
```

## This note's tasks, done ones too

```query title="Playground tasks" limit=20
is:task #playground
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

```query title="Journal" sort=modified limit=5
#journal
```

## Words: notes and files

```query title="Anything about gardens" limit=5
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

```query title="Latest notes" sort=modified limit=10
is:note
```

## Tags

```tags title="All tags" limit=10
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
