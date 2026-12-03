# Markdown showcase

Markling renders CommonMark plus GitHub Flavored Markdown, with ==highlights== and coloured code blocks.

## Text

Plain text with **bold**, *italic*, ***both***, ~~strikethrough~~, ==highlighted== and `inline code`.
A new line inside a paragraph
is shown as a line break, as typed.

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
- [/] Something in progress
- [-] Something cancelled
* [ ] A task with an asterisk
1. [ ] A numbered task

Tasks and ordinary items can share a list:

- Plain item
- [ ] A task in the same list, long enough to wrap onto a second line on a phone screen
- [x] Done task
  - [ ] A nested task
  - A nested plain item
- Another plain item

## Links

- External: [Markling on GitHub](https://github.com/dsolera/markling-notes)
- Bare URL: https://commonmark.org
- Mail: <mailto:someone@example.com>
- Wikilink: [[Welcome]], with display text: [[Welcome|back to the start]]
- A link to a note by relative path: [Garden plan](Projects/Garden%20plan.md)
- An attachment that is not an image: [seed list](Projects/attachments/seed-list.txt)

## Table

| Left | Centre | Right |
| :--- | :----: | ----: |
| one  |  two   |     3 |
| four |  five  |     6 |

## Code

Code blocks that name their language are coloured, the same way in view mode and in the editor.

```ts
// A typed greeting.
interface Person {
  name: string;
  age?: number;
}

export function greet(person: Person): string {
  const when = new Date().getHours() < 12 ? "morning" : "day";
  return `Good ${when}, ${person.name}!`;
}
```

```python
def fibonacci(n: int) -> list[int]:
    """The first n Fibonacci numbers."""
    a, b = 0, 1
    result = []
    for _ in range(n):
        result.append(a)
        a, b = b, a + b
    return result
```

```sh
# Copy the sample notes into the development data folder.
mkdir -p data/notes && cp -r --update=none samples/notes/. data/notes/
```

```json
{ "name": "markling", "private": true, "version": "0.1.0" }
```

```css
.markdown mark {
  background: var(--mark-bg); /* yellow, softer in dark mode */
}
```

```
A block without a language stays plain.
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
