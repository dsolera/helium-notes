import { expect, test } from "bun:test";
import { iconNames, iconProblem, iconSet } from "./diagram-icons";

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
