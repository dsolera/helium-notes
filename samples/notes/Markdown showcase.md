# Markdown showcase

Markling renders CommonMark plus GitHub Flavored Markdown.

## Text

Plain text with **bold**, *italic*, ***both***, ~~strikethrough~~ and `inline code`.
A line break follows,  
and this is the next line.

> A blockquote can hold **formatting** too.
>
> > And it can nest.

---

## Lists

- An item
- Another item
  - Nested item
  - Another nested item
    1. Numbered inside
    2. Second

1. First
2. Second
3. Third

## Tasks

- [ ] Something to do [due: 2026-12-01]
- [x] Something done
* [ ] A task with an asterisk
1. [ ] A numbered task

## Links

- External: [Markling on GitHub](https://github.com/dsolera/markling-notes)
- Bare URL: https://commonmark.org
- Mail: <mailto:someone@example.com>
- Wikilink: [[Welcome]], with display text: [[Welcome|back to the start]]
- A link to a note by relative path: [Garden plan](projects/Garden%20plan.md)
- An attachment that is not an image: [seed list](projects/attachments/seed-list.txt)

## Table

| Left | Centre | Right |
| :--- | :----: | ----: |
| one  |  two   |     3 |
| four |  five  |     6 |

## Code

```ts
function greet(name: string): string {
  return `Hello, ${name}!`;
}
```

    Indented code block

## HTML

Raw HTML is shown as text, never run: <b>not bold</b> <script>alert(1)</script>

## Heading levels

# Heading 1
## Heading 2
### Heading 3
#### Heading 4
##### Heading 5
###### Heading 6

#markdown
