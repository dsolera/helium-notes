import { expect, test } from "bun:test";
import { watchChanges } from "./change-watch";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("called only when the number differs from the last one dealt with, also across pages", async () => {
  let number = "1";
  let calls = 0;
  const known = {};
  const options = { ask: async () => number, visible: () => true, known, every: 5 };
  const first = watchChanges(async () => (calls++, true), options);
  await wait(30);
  expect(calls).toBe(0);
  number = "2";
  await wait(30);
  expect(calls).toBe(1);
  first.stop();
  number = "3";
  await wait(30);
  expect(calls).toBe(1);
  // The next page finds what changed in between.
  const next = watchChanges(async () => (calls++, true), options);
  await wait(30);
  expect(calls).toBe(2);
  next.stop();
});

test("a change that could not be looked at is tried again", async () => {
  let calls = 0;
  const watch = watchChanges(async () => ++calls >= 3, { ask: async () => "2", visible: () => true, known: { number: "1" }, every: 5 });
  await wait(60);
  expect(calls).toBe(3);
  watch.stop();
});

test("failures are tried again soon; hidden, nothing is asked until resumed", async () => {
  let asked = 0;
  let visible = true;
  let calls = 0;
  const watch = watchChanges(async () => (calls++, true), {
    ask: async () => {
      if (++asked < 3) throw new Error("no network yet");
      return "2";
    },
    visible: () => visible,
    known: { number: "1" },
    every: 10_000,
    retries: [5, 5],
  });
  await wait(50);
  expect([asked, calls]).toEqual([3, 1]);
  visible = false;
  watch.resume();
  await wait(20);
  expect(asked).toBe(3);
  visible = true;
  watch.resume();
  await wait(20);
  expect(asked).toBe(4);
  watch.stop();
});

test("a request left hanging does not hold up the next one", async () => {
  let asked = 0;
  let calls = 0;
  const watch = watchChanges(async () => (calls++, true), {
    ask: () => (++asked === 1 ? new Promise<string>(() => {}) : Promise.resolve("2")),
    visible: () => true,
    known: { number: "1" },
    every: 10_000,
  });
  watch.resume();
  await wait(20);
  expect(calls).toBe(1);
  watch.stop();
});
