import { expect, test } from "bun:test";
import { diagramSource, ICON_PATTERN, iconAt, iconNames, iconProblem, iconSet, iconSvg, iconText } from "./icons";

test("the icons a diagram names, in labels and in icon shapes", () => {
  expect(iconNames('A[fa:fa-car Car] --> B[fab:fa-github]\nC@{ icon: "far:bell" }\nD["sofa:fa-x"]')).toEqual([
    { text: "fa:fa-car", prefix: "fa", name: "car" },
    { text: "fab:fa-github", prefix: "fab", name: "github" },
    { text: "far:bell", prefix: "far", name: "bell" },
  ]);
});

test("fa finds solid icons, then brands; fas only solid; far regular; fab brands", async () => {
  const fa = await iconSet("fa");
  expect(fa.prefix).toBe("fa");
  expect(fa.icons.car).toBeDefined();
  expect(fa.icons.github).toBeDefined();
  expect((await iconSet("fas")).icons.github).toBeUndefined();
  expect((await iconSet("far")).icons.bell).toBeDefined();
  expect((await iconSet("fab")).icons.car).toBeUndefined();
  expect(await iconProblem({ text: "fa:fa-github", prefix: "fa", name: "github" })).toBeNull();
  expect(await iconProblem({ text: "fab:fa-car", prefix: "fab", name: "car" })).toContain("no icon fab:fa-car");
});

test("icon: in a note: a Font Awesome name, /outline, and nothing glued to it", () => {
  const at = (text: string) => {
    const i = text.indexOf("icon:");
    const icon = i < 0 ? null : iconAt(text, i);
    return icon && { name: icon.name, outline: icon.outline, rest: text.slice(icon.end) };
  };
  expect(at("icon:car")).toEqual({ name: "car", outline: false, rest: "" });
  expect(at("Buy icon:cart-shopping now")).toEqual({ name: "cart-shopping", outline: false, rest: " now" });
  expect(at("(icon:bell/outline).")).toEqual({ name: "bell", outline: true, rest: ")." });
  expect(at("icon:0, icon:car-side")).toEqual({ name: "0", outline: false, rest: ", icon:car-side" });
  expect(at("*icon:star*")).toEqual({ name: "star", outline: false, rest: "*" });
  // Inside a word, a path, an address or a tag; a name in capitals, a trailing - or a wrong style.
  for (const text of ["favicon:car", "a/icon:car", "x.icon:car", "#icon:car", "a-icon:car", "icon:Car", "icon:car-", "icon:car/bold", "icon:car/outlines", "icon:carX", "icon:", "icon: car", "icon:car_x"]) {
    expect(at(text)).toBeNull();
  }
  expect([..."icon:a icon:b/outline xicon:c".matchAll(ICON_PATTERN)].map((m) => m[0])).toEqual(["icon:a", "icon:b/outline"]);
  expect(iconText("bell", true)).toBe("icon:bell/outline");
});

test("a diagram's icon: in Mermaid's syntax: labels and icon shapes", () => {
  expect(diagramSource('A[icon:car Car] --> B["icon:bell/outline Bell"]\nC@{ icon: "icon:tree", label: "T" }\nD@{ icon: \'icon:bell/outline\' }\nE[fa:fa-x]')).toBe(
    'A[fa:fa-car Car] --> B["far:fa-bell Bell"]\nC@{ icon: "fa:tree", label: "T" }\nD@{ icon: \'far:bell\' }\nE[fa:fa-x]',
  );
  expect(iconNames('A[icon:car] --> B[icon:bell/outline]\nC@{ icon: "icon:tree" }')).toEqual([
    { text: "icon:car", prefix: "fa", name: "car" },
    { text: "icon:bell/outline", prefix: "far", name: "bell" },
    { text: "icon:tree", prefix: "fa", name: "tree" },
  ]);
});

test("what is wrong with an icon: name, and its SVG", async () => {
  expect(await iconProblem({ text: "icon:github", prefix: "fa", name: "github" })).toBeNull();
  expect(await iconProblem({ text: "icon:bell/outline", prefix: "far", name: "bell" })).toBeNull();
  expect(await iconProblem({ text: "icon:carr", prefix: "fa", name: "carr" })).toBe("no icon icon:carr in Font Awesome Free 7");
  expect(await iconProblem({ text: "icon:car/outline", prefix: "far", name: "car" })).toBe("icon:car/outline: car has no outline style in Font Awesome Free 7, write icon:car");
  const set = await iconSet("fa");
  const svg = iconSvg(set, "car")!;
  expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 640 640" width="1em" height="1em" aria-hidden="true" focusable="false"><path fill="currentColor" d="M/);
  expect(svg.endsWith("</svg>")).toBe(true);
  expect(iconSvg(set, "carr")).toBeNull();
});
