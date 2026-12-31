# Markdown showcase

Helium Notes renders CommonMark plus GitHub Flavored Markdown, with ==highlights== and coloured code blocks.

## Text

Plain text with **bold**, *italic*, ***both***, ~~strikethrough~~, ==highlighted== and `inline code`.
A new line inside a paragraph
is shown as a line break, as typed.

> A blockquote can hold **formatting** too.
>
> > And it can nest.

---

## Lists

* An item
* Another item
  * Nested item
  * Another nested item
    1. Numbered inside
    2. Second

1. First
2. Second
3. Third

## Tasks

* [ ] Something to do [due: 2026-12-01]
* [x] Something done
* [/] Something in progress
* [-] Something cancelled
- [ ] A task with a hyphen
1. [ ] A numbered task

Tasks and ordinary items can share a list:

* Plain item
* [ ] A task in the same list, long enough to wrap onto a second line on a phone screen
* [x] Done task
  * [ ] A nested task
  * A nested plain item
* Another plain item

## Links

* External: [Helium Notes on GitHub](https://github.com/dsolera/helium-notes)
* Bare URL: https://commonmark.org
* Mail: <mailto:someone@example.com>
* Wikilink: [[Welcome]], with display text: [[Welcome|back to the start]]
* A link to a note by relative path: [Garden plan](Projects/Garden%20plan.md)
* An attachment that is not an image: [seed list](Projects/Attachments/seed-list.txt)
* A video, alone on its line, plays when tapped, and nothing is asked of its site until then:

![Me at the zoo, the first video on YouTube](https://www.youtube.com/watch?v=jNQXAC9IVRw)

A section of another note, shown in place, by writing it alone on its line (`![[Garden plan#To do]]`):

![[Garden plan#To do]]

## Icons

Font Awesome Free icons by name: icon:seedling Garden, icon:cart-shopping Shopping, icon:github Code, and an outline one, icon:bell/outline. Typing `icon:` while editing offers them all.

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
{ "name": "helium-notes", "private": true, "version": "0.1.0" }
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

## QR codes

```qr caption="Helium Notes"
https://helium-notes.com
```

```qr caption="Guest Wi-Fi" text=no
WIFI:T:WPA;S:Home guests;P:correct-horse;;
```

## Math

Shown as typeset formulas and worked-out sums once Math is on in Settings; otherwise as written.

A formula in a line: $E = mc^2$, or the roots $x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$. Amounts of money stay text: it cost $5 and $10, and \$20 is always a dollar.

$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$

```math
\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
```

A calculation, each line with its result:

```calc precision=2
price = 12.50
qty = 3

# Totals
subtotal = price * qty
total = subtotal * (1 + 22%)   # with VAT
42 km / 3.5 h to km/h
sqrt(2) * pi
```

The total is `=total` €, or `=round(total / qty, 2)` € each.

A table's cells can use each other: `B1` is the second column of the first row under the header, `B1:B3` a range, `above` the numbers above.

| Day      |                   Km | Of the trip [decimals: 1] |
| -------- | -------------------: | ------------------------: |
| Friday   |                   12 |      `=B1 / trip * 100` % |
| Saturday |                   31 |      `=B2 / trip * 100` % |
| Sunday   |                   18 |      `=B3 / trip * 100` % |
| Total    | `=trip = sum(above)` |                           |
| Longest  |        `=max(B1:B3)` |                           |

The trip was `=trip` km, `=round(trip / 3, 1)` km a day.

## HTML

A few tags work: press <kbd>Ctrl</kbd>+<kbd>K</kbd> to search. Water is H<sub>2</sub>O, the bed is 6 m<sup>2</sup>.
Some <u>underlined</u>, <ins>inserted</ins>, <s>struck</s>, <del>deleted</del> and <small>small</small> text, and <abbr title="HyperText Markup Language">HTML</abbr> (hover it).
A line break<br>inside a line, and **<kbd>Esc</kbd> inside bold**.
<!-- This comment is hidden in view mode, but search finds it: showcase-comment -->

| Key | Does |
| --- | --- |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | done<br>(Escape too) |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | find and replace |

<details>
<summary>A folded section with **Markdown** inside</summary>

* Lists, `code` and [[Welcome|links]] work in here.
* Tap the title again to fold it.

</details>

<details open><summary>Open from the start</summary>

Written `<details open>`.

</details>

Everything else is shown as text, never run: <b>not bold</b> <span style="color: red">not red</span> <script>alert(1)</script>, and so is a tag left open: <u>not underlined.

## Heading levels

# Heading 1
## Heading 2
### Heading 3
#### Heading 4
##### Heading 5
###### Heading 6

#markdown
