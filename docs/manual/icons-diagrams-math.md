# Icons, diagrams, QR codes and math

[Manual](../../README.md) · [Setup and configuration](../../README.md)

## Icons

`icon:` and an icon's name put an icon from [Font Awesome Free](https://fontawesome.com/search?ic=free) (CC BY 4.0, bundled) in the text, one line high and in the colour of the text around it:

```markdown
## icon:seedling Garden plan
* [ ] icon:cart-shopping Buy compost
Repo: icon:github · Rating: icon:star icon:star icon:star/outline
```

* The names are Font Awesome's own, as on its site: `icon:car` is the solid icon, or the brand of that name (`icon:github`). `icon:bell/outline` is the outline style, which 169 icons have (Font Awesome calls it regular).
* Icons work in paragraphs, headings, tasks, tables, quotes and a link's text. Not in code, note names, tags or attribute values, nor inside a word or an address (`favicon:x`); write `icon\:car` for the text itself.
* An icon adds no words: a search for "car" does not find a note for its icon, and a heading's link and the table of contents leave it out (`## icon:seedling Garden plan` is `#garden-plan`).
* A name that does not exist is shown as written, underlined; hover it for the reason. The icons are loaded the first time a note uses them, and kept for offline use after that; offline before then, they are shown as written too.
* **The toolbar's star** opens every icon in a dialog, to find one without knowing its name: search it (as below), pick a category (Font Awesome's own, and Brands), or turn **Outline** on for the icons that have that style. The icons you used last on the device come first. A tap writes it where the cursor is and closes the dialog. With the cursor on an icon already there, the dialog opens with that icon's name in the search, and the one you choose replaces it.
* **While editing**, typing `icon:` opens a list of the icons, each drawn beside its name, narrowing as you type: by name, by a word of it (`shopping` finds `cart-shopping`), or by Font Awesome's own search words (`money` finds `dollar-sign`). Icons with an outline style are offered that way too, and after `/` only those. It works in a ```` ```mermaid ```` block as well.
* An AI agent connected through MCP ([docs/mcp.md](../mcp.md)) is told how to write icons, and an icon name that does not exist comes back to it as a warning, with the line. The note is saved either way.

## Diagrams

With diagrams on, a code block whose language is `mermaid` is drawn as a [Mermaid](https://mermaid.js.org/) diagram when you read the note: flowcharts, sequence, class, state and entity diagrams, gantt charts, pies, mind maps, timelines, git graphs and Mermaid's other types.

````markdown
```mermaid
flowchart LR
  Seed --> Sprout --> Harvest
```
````

They are off until turned on in **Settings** → Notes → Diagrams, or in `/data/config.yaml` (`mermaid:` / `enabled: true`; no restart, the same for Docker Compose and `docker run`). The notes are the same either way: off, the blocks are shown as code, and GitHub, GitLab and Obsidian draw them as well.

* Diagrams take the app's colours, light or dark, and its font, at their own size, shrunk to fit the column when wider. Tap one to open it full screen and zoom in (see [Links and images](writing.md#links-and-images)).
* A diagram with a mistake stays code, with Mermaid's message under it; Edit to fix it. Offline, diagrams are shown as code.
* **Icons**, written as in the text ([Icons](#icons)): `icon:car` or `icon:bell/outline` in a label, or an icon of its own, `A@{ icon: "icon:car", label: "Car" }`. Mermaid's own way works too: `fa:fa-car` in a label (`fa` and `fas` for the solid icons, `far` regular, `fab` brands; `fa` finds brands too, as in `fa:fa-github`), `A@{ icon: "fa:car" }` for an icon of its own. An icon name that does not exist shows nothing in a diagram.
* Labels may use `<b>`, `<i>`, `<u>`, `<ins>`, `<s>`, `<del>`, `<sub>`, `<sup>` and `<br>`, and Mermaid's Markdown strings (`` A["`**bold**`"] ``); any other HTML, `<kbd>` and `<small>` included, is shown as written. Settings written in a diagram (`%%{init: …}%%`, a `config:` header) cannot change its theme, colours, font or labels: Helium Notes sets those.
* While editing, the diagram's source is coloured, and `mermaid` is suggested after ```` ``` ````.
* An AI agent connected through MCP ([docs/mcp.md](../mcp.md)) is told how to write diagrams while they are on, and each diagram it writes is checked: what Mermaid cannot read, and an icon that does not exist, comes back to it as a warning, with the line, so it can fix it. The note is saved either way.

## QR codes

A code block whose language is `qr` is drawn as a QR code when you read the note, to scan with a phone: an address, a Wi-Fi network, a contact card or any other text. Always on, with nothing to set up.

````markdown
```qr
https://example.com
```

```qr caption="Guest Wi-Fi" text=no
WIFI:T:WPA;S:Home guests;P:correct-horse;;
```
````

* The code holds the block's text exactly as written, on one line or several. For Wi-Fi, `S:` is the network's name and `P:` its password; put a `\` before any `\`, `;`, `,`, `:` or `"` in them.
* It is black on white in every theme, so any phone can read it. Tap it to open it full screen and zoom in.
* **The text is shown under the code**, with a Copy button, and a web address is a link. `text=no` hides it, and `caption="…"` adds a caption. Hiding is not protection: anyone who can open the note can scan the code, or press Edit.
* A code holds up to 2331 bytes (fewer characters with accents or emoji); the less it holds, the easier it is to scan. A block with no text, too much, or another setting stays code, with the reason under it.
* The notes stay plain Markdown: other apps show the block as code. So does Helium Notes offline, until the device has drawn a QR code once, and a note's history, `text=no` or not.
* While editing, `qr` is suggested after ```` ``` ````. An AI agent connected through MCP ([docs/mcp.md](../mcp.md)) is told how to write QR codes, and warned of one that cannot be drawn.

## Math and calculations

With math on, formulas written in LaTeX are typeset when you read the note, and calculations are worked out.

| Write | Shows |
| --- | --- |
| `$E = mc^2$` | a formula in the line |
| `$$` on a line, the formula, `$$` on a line (or all on one line: `$$x^2$$`) | a formula on its own, centred |
| a code block whose language is `math` | the same, as GitHub writes it |
| a code block whose language is `calc` | each line worked out, its result after it |
| `` `=total` `` (inline code starting with `=`) | the value of the expression |

````markdown
[servings: 4]

```calc precision=2
price = 12.50
qty = 3
subtotal = price * qty
total = subtotal * (1 + 22%)   # with VAT
flour = 125 g * servings / 2
42 km / 3.5 h to km/h
```

The total is `=total` €, `=round(total / servings, 2)` each.
````

Math is off until turned on in **Settings** → Notes → Math, or in `/data/config.yaml` (`math:` / `enabled: true`; no restart, the same for Docker Compose and `docker run`). The notes are the same either way: off, everything is shown as written (the dollars too), and GitHub, GitLab and Obsidian typeset `$…$`, `$$` and `math` blocks as well. Results are never written into the note.

* **Dollars**: a `$` starts a formula only when the next character is not a space, and the formula ends at the next `$`, which must follow a character that is not a space and not be followed by a digit. On the same line. So "it cost $5 and $10" stays text; `\$` is always a dollar sign. `$$` is never in a line: `$$` blocks start a line, and end on a line ending with `$$`, with no blank line inside.
* Formulas are typeset by [Temml](https://temml.org/) as MathML, which the browser draws: LaTeX's math commands, `\frac`, `\sqrt`, `\sum`, `\int`, matrices, `\begin{aligned}` and so on. A macro defined with `\def` holds for the rest of that note. Letters and digits are in the app's font; symbols it does not have (big operators, brackets that stretch) come from the device's math font. Links, styles and classes written in a formula (`\href`, `\style`, `\class`) are not allowed.
* **Calculations** use [mathjs](https://mathjs.org/)'s syntax, one per line: `+ - * / ^`, parentheses, percentages (`22%`; `a + 22%` adds 22 % of `a`), functions (`sqrt`, `round(x, 2)`, `sin`, `log`, `max`…), constants (`pi`, `e`), units and conversions (`42 km / 3.5 h to km/h`, `5 cups to ml`). `name = …` keeps a value for the lines after, in this block and the next ones of the note; `f(x) = x^2` defines a function. `#` starts a comment, which is shown after the result; a line of only a comment is shown as a note. A line that only gives a number to a name (`price = 12.50`) shows no result.
* `precision=2` after `calc` rounds that block's results to 2 decimals; otherwise up to 12 significant digits are shown (`0.1 + 0.2` is `0.3`). Money is a plain number: write the currency next to an inline value, as above.
* The note's **attributes** with a number as value (`[servings: 4]`, in the text or the frontmatter) can be used by name, when the name is made of letters, digits and `_` only. A line of a calculation giving the same name a value wins after it.
* An inline `` `=expression` `` uses every variable of the note, from all its calculations, wherever they are.
* **In a table**, a calculation in a cell can use the table's other cells, like a small spreadsheet:

  ```markdown
  | Item  | Qty | Price | Total                 |
  | ----- | --: | ----: | --------------------: |
  | Seeds |   3 |  2.50 |              `=B1*C1` |
  | Pots  |  10 |  1.20 |              `=B2*C2` |
  | Total |     |       | `=total = sum(above)` |

  With VAT, `=round(total * 1.22, 2)` €.
  ```

  * A cell is its column's letter and its row's number, in capitals: `B1` is the second column of the first row under the header. `D1:D4` is a range, for functions such as `sum`, `mean`, `min`, `max` and `count`. `above` is all the numbers above the cell in its column: best for totals, as it stays right whatever rows you add. (Under a subtotal, use a range, or the subtotal is counted too.)
  * `=total = …` also gives the value a name, for the table's other cells, `calc` blocks after the table and inline values anywhere in the note.
  * Cells hold plain numbers (`1234.50`), percentages (`22%`), numbers with a unit (`125 g`) or calculations; a currency sign is ignored. An empty cell is 0. Ranges and `above` skip text and empty cells. A number with commas or spaces (`12,50`, `1 234`) is an error rather than left out of a sum.
  * `[decimals: 2]` in a column's header (`| Total [decimals: 2] |`) shows that column's results with two decimals: `19.50`, not `19.5`. The setting itself is not shown when reading. Only what is shown changes: sums use the whole values, and numbers you typed stay as written. A name given in that column, used alone in the text (`` `=total` ``), has the same decimals; in a calculation use `round`.
  * While editing, the cursor's cell is named after its row (`D3`), once the table has a calculation. The toolbar's table buttons, Enter, and Alt+↑ and ↓ keep references on the same cells as rows and columns come, go and move; a reference to a deleted cell becomes `deleted`, an error until you change it. Rows typed, pasted or removed by hand leave references as they are.
  * When reading, hover a value to see its cell and expression, or an error's reason. Only cells of the same table can be used.
* A formula with a mistake stays as written, underlined in red, with the reason under a `$$` block or as the tooltip of a formula in a line; a calculation line with a mistake shows the reason on its line, and the next lines go on. Offline, before the math code has been loaded once, everything is shown as written.
* While editing, formulas in dollars are coloured, the dollars dimmed; `math` blocks are coloured as LaTeX and `calc` blocks as calculations.
* An AI agent connected through MCP ([docs/mcp.md](../mcp.md)) is told how to write math and calculations while math is on, and what it writes is checked: a formula Temml cannot read, or a calculation line that cannot be parsed, comes back to it as a warning, with the line. The note is saved either way.
