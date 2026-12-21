// The sample notes and templates (samples/), embedded in the compiled executable for a demo
// (demo.ts, Requirements: 56), as the fonts are (fonts.ts): `type: "file"` gives each one's path,
// inside the executable once compiled, in the repository otherwise. demo.test.ts checks that this
// list is the samples folder as it is: add a sample there and here together.
import sample0 from "../../samples/notes/Attachments/hills-at-sunset.png" with { type: "file" };
import sample1 from "../../samples/notes/Dashboard.md" with { type: "file" };
import sample2 from "../../samples/notes/Home.md" with { type: "file" };
import sample3 from "../../samples/notes/Journal/2026-11-24.md" with { type: "file" };
import sample4 from "../../samples/notes/Journal/2026-11-25.md" with { type: "file" };
import sample5 from "../../samples/notes/Markdown showcase.md" with { type: "file" };
import sample6 from "../../samples/notes/Projects/Attachments/garden-layout.svg" with { type: "file" };
import sample7 from "../../samples/notes/Projects/Attachments/seed-list.txt" with { type: "file" };
import sample8 from "../../samples/notes/Projects/Attachments/seedlings.png" with { type: "file" };
import sample9 from "../../samples/notes/Projects/Garden plan.md" with { type: "file" };
import sample10 from "../../samples/notes/Projects/Ideas.md" with { type: "file" };
import sample11 from "../../samples/notes/Recipes/Pasta al pomodoro.md" with { type: "file" };
import sample12 from "../../samples/notes/Shopping list.md" with { type: "file" };
import sample13 from "../../samples/notes/Welcome.md" with { type: "file" };
import sample14 from "../../samples/notes/Widget playground.md" with { type: "file" };
import sample15 from "../../samples/notes/Work/Ideas.md" with { type: "file" };
import sample16 from "../../samples/templates/Default.md" with { type: "file" };
import sample17 from "../../samples/templates/Journal.md" with { type: "file" };
import sample18 from "../../samples/templates/Meeting.md" with { type: "file" };
import sample19 from "../../samples/templates/Project.md" with { type: "file" };

/** Each sample: its path inside samples/ (`notes/…` or `templates/…`), and where its content is. */
export const DEMO_SAMPLES: readonly (readonly [string, string])[] = [
  ["notes/Attachments/hills-at-sunset.png", sample0],
  ["notes/Dashboard.md", sample1],
  ["notes/Home.md", sample2],
  ["notes/Journal/2026-11-24.md", sample3],
  ["notes/Journal/2026-11-25.md", sample4],
  ["notes/Markdown showcase.md", sample5],
  ["notes/Projects/Attachments/garden-layout.svg", sample6],
  ["notes/Projects/Attachments/seed-list.txt", sample7],
  ["notes/Projects/Attachments/seedlings.png", sample8],
  ["notes/Projects/Garden plan.md", sample9],
  ["notes/Projects/Ideas.md", sample10],
  ["notes/Recipes/Pasta al pomodoro.md", sample11],
  ["notes/Shopping list.md", sample12],
  ["notes/Welcome.md", sample13],
  ["notes/Widget playground.md", sample14],
  ["notes/Work/Ideas.md", sample15],
  ["templates/Default.md", sample16],
  ["templates/Journal.md", sample17],
  ["templates/Meeting.md", sample18],
  ["templates/Project.md", sample19],
];
