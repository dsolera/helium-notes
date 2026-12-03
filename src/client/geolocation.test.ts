import { expect, test } from "bun:test";
import { type Fix, locate } from "./geolocation";

const DENIED = 1;
const UNAVAILABLE = 2;

/** A Geolocation that reports what the test tells it to. */
function fakeGeolocation() {
  let success: PositionCallback | null = null;
  let failure: PositionErrorCallback | null = null;
  let cleared = false;
  const geolocation = {
    watchPosition(ok: PositionCallback, err?: PositionErrorCallback | null) {
      success = ok;
      failure = err ?? null;
      return 7;
    },
    clearWatch(id: number) {
      if (id === 7) cleared = true;
    },
    getCurrentPosition() {},
  } as unknown as Geolocation;
  return {
    geolocation,
    fix(lat: number, lon: number, accuracy: number) {
      success!({ coords: { latitude: lat, longitude: lon, accuracy } } as GeolocationPosition);
    },
    fail(code: number) {
      failure!({ code, PERMISSION_DENIED: DENIED, POSITION_UNAVAILABLE: UNAVAILABLE, TIMEOUT: 3 } as GeolocationPositionError);
    },
    get cleared() {
      return cleared;
    },
  };
}

test("watches until a fix is good enough, keeping only better ones", async () => {
  const fake = fakeGeolocation();
  const seen: Fix[] = [];
  const { result } = locate(fake.geolocation, { good: 20, onFix: (f) => seen.push(f) });
  fake.fix(45.1, 9.1, 300);
  fake.fix(45.2, 9.2, 500); // worse: ignored
  fake.fix(45.3, 9.3, 15);
  expect(await result).toEqual({ fix: { lat: 45.3, lon: 9.3, accuracy: 15 } });
  expect(seen.map((f) => f.accuracy)).toEqual([300, 15]);
  expect(fake.cleared).toBe(true);
});

test("at the time limit, the best fix so far; without one, unavailable", async () => {
  const some = fakeGeolocation();
  const withFix = locate(some.geolocation, { timeout: 10 });
  some.fix(45, 9, 120);
  expect(await withFix.result).toEqual({ fix: { lat: 45, lon: 9, accuracy: 120 } });

  const none = fakeGeolocation();
  expect(await locate(none.geolocation, { timeout: 10 }).result).toEqual({ error: "unavailable" });
  expect(none.cleared).toBe(true);
});

test("a refusal ends it; a passing failure after a fix does not", async () => {
  const denied = fakeGeolocation();
  const a = locate(denied.geolocation);
  denied.fail(DENIED);
  expect(await a.result).toEqual({ error: "denied" });

  const flaky = fakeGeolocation();
  const b = locate(flaky.geolocation, { timeout: 10 });
  flaky.fix(45, 9, 60);
  flaky.fail(UNAVAILABLE);
  expect(await b.result).toEqual({ fix: { lat: 45, lon: 9, accuracy: 60 } });

  const nothing = fakeGeolocation();
  const c = locate(nothing.geolocation);
  nothing.fail(UNAVAILABLE);
  expect(await c.result).toEqual({ error: "unavailable" });
});

test("using it now takes the best fix so far; with none yet, nothing", async () => {
  const fake = fakeGeolocation();
  const locating = locate(fake.geolocation);
  fake.fix(45, 9, 107);
  locating.use();
  expect(await locating.result).toEqual({ fix: { lat: 45, lon: 9, accuracy: 107 } });
  expect(fake.cleared).toBe(true);

  const early = locate(fakeGeolocation().geolocation);
  early.use();
  expect(await early.result).toEqual({ cancelled: true });
});

test("cancelling uses nothing, even a fix that arrives after", async () => {
  const fake = fakeGeolocation();
  const locating = locate(fake.geolocation);
  fake.fix(45, 9, 80);
  locating.cancel();
  fake.fix(45, 9, 5);
  expect(await locating.result).toEqual({ cancelled: true });
  expect(fake.cleared).toBe(true);
});
