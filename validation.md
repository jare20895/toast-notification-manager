# Validation

Last run on 2026-12-03 from a clean copy of the project folder on Linux with Node.js 22.23.5, npm 10.9.9, TypeScript 5.9.3, Vitest 5.1.0, Vite 7.3.8, React 18.3.1, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, and jsdom 25.0.1.

## Commands Run

```bash
npm ci && npm run build && npm test && npm run lint && npm pack && npm audit --audit-level=low   # the release command
gzip -9 of dist/manager.js and dist/index.js concatenated, and of esbuild --bundle --minify builds of src/index.ts and src/react.ts (react external)
npx tsc --noEmit --module NodeNext --moduleResolution NodeNext --target ES2022 --strict --skipLibCheck examples/usage.ts
```

## Output Produced

- The release command exits 0.
- `npm test`: `Test Files  2 passed (2)`, `Tests  41 passed (41)`: 38 manager tests with a manual clock (`tests/manager.test.ts`), including the regression tests for every bug listed below, and three React hook tests in jsdom (`tests/react.test.tsx`).
- `npm run lint`: no errors.
- `npm pack`: `toast-notification-manager-0.1.0.tgz`, package size 6.8 kB, unpacked 19.5 kB, 9 files.
- `npm audit --audit-level=low`: `found 0 vulnerabilities`. The lockfile moves `ws` (a jsdom test dependency) from 8.22.0 to 8.23.1 for GHSA-37g9-w4hg-h9qr; nothing in the published package depends on it.
- `examples/usage.ts` type-checks.
- Size of the core: **1,438 bytes gzipped** (3,186 bytes minified) as a minified esbuild bundle, which is what an application ships. The unminified `dist/manager.js` plus `dist/index.js` (comments included) is 9,273 bytes, **2,817 bytes gzipped**. Against the 2 KB target, the shipped (minified) size passes; the raw `dist` size does not. The React hook adds 161 bytes gzipped (minified, React external).

## Clean-stage run and tarball install

The release command above ran in a fresh copy of the project with no `node_modules` or `dist`, and exited 0. An earlier run of the same stage (Node.js 22.23.4) installed the packed tarball into an empty scratch project with no build step, and a plain Node import of `toast-notification-manager` listed the documented exports.

## Real-timer check in Node.js (current code)

A throwaway script (not committed) imported the built `dist/index.js` and used the real timers, with `defaultDuration` 1000 ms and `exitDelay` 200 ms. A plain toast was gone after **1,202 ms** (1,200 expected), and a toast paused at 400 ms and resumed at 1,400 ms was gone after **2,200 ms** (2,200 expected).

## Real browser check (Chromium 153, real timers, React 18 hook; before the fixes of 2026-12-03)

A throwaway page (not committed) bundled the manager and `useToasts` with esbuild and rendered the list in React, with `defaultDuration` 1000 ms and `exitDelay` 200 ms. It was not re-run after the fixes below; the Node.js check above covers the changed timer code:

- A plain toast was gone from the page after **1,211 ms** (1,000 + 200 expected).
- A toast paused at 400 ms and resumed at 1,400 ms was gone after **2,210 ms** (1,000 + 1,000 pause + 200 expected), so the time left was kept across the pause.
- `add({ duration: -1 })` threw a `RangeError` and put nothing on the page.
- With one subscriber that throws and another that counts, `add` returned normally, the toast was listed, the counting subscriber was called, and the error surfaced as an uncaught error on the next tick (`Uncaught Error: boom`).

## Bugs found and fixed during validation

- `pause()` had a leftover branch that read `pauseOnHover` and did nothing. The branch was removed, and the comment now says where per-toast pausing belongs (the UI).
- Two tests expected a dismissed toast to be listed as "out" with `exitDelay` 0. With no exit delay, the toast is removed in the same step, which is the right behaviour; the tests now say so.
- A test assertion compared a value with a conditional that could never fail. It is replaced by a direct comparison of the two live ids.

- `add({ duration: -1 })`, `NaN` and a string were accepted and produced a toast with no timer, one that never expired (checked on the old code with a manual clock: still listed after 1,000 seconds), and `null` silently fell back to the default. A caller who writes `-1` meaning "forever" got the right result by accident, and one who writes `"3000"` got a toast that never leaves. They now throw a `RangeError` before any state changes, for `add`, `update`, and `defaultDuration`.
- A subscriber that threw inside `notify()` made `add()` throw after the toast was already stored, and stopped later subscribers from being told. Each listener now runs in its own `try`; errors go to `onListenerError`, or are re-thrown on the next tick. Both fixes have tests that fail on the old code.

Found in the pre-release audit (2026-12-03), each reproduced on the old code first and covered by a test that fails on it (17 of the 18 new tests fail on the old code; the 18th checks that `maxToasts: Infinity` still means no limit):

- **Wrong order for toasts added in the same millisecond.** Ties were broken by comparing ids as strings, so ten toasts added in one handler listed as `toast-9 … toast-2, toast-10, toast-1`, and custom ids sorted alphabetically. Worse, `maxToasts` used the same comparison to pick the "oldest": with `maxToasts: 1`, adding `b` then `a` dismissed `a`, the toast just added. The manager now keeps its list in creation order and uses that for display and for the maximum; the exported `stackOrder` sorts by `createdAt` and keeps the given order for ties.
- **A generated id could collide with a caller's id.** After `add({ id: "toast-2" })`, the second `add` without an id threw `toast id toast-2 already exists` (or, with `preventDuplicates`, silently replaced the caller's toast). Generated ids now skip ids in use.
- **Re-adding a dismissed toast's id threw.** `add({ id: "saved" })`, `dismiss("saved")`, then `add({ id: "saved" })` within the 200 ms exit delay threw. A toast that is leaving no longer blocks its id; it is replaced at once, and its pending removal is cancelled so it cannot remove the new toast.
- **Durations over about 24.8 days were dismissed at once.** `setTimeout` treats a delay above 2^31 - 1 ms as 1 ms (Node.js printed `TimeoutOverflowWarning`, and a 3,000,000,000 ms toast was dismissed within 50 ms). Long durations are now waited out in steps.
- **A clock set backwards added time to a toast.** `pause()` computed elapsed time as `now - startedAt`, which goes negative if the system clock moves back; with the clock moved back an hour, a 5 s toast stayed for an hour. Elapsed time is now kept between 0 and the time left.
- **`update` with `undefined` fields blanked the toast.** `update(id, { message: undefined, duration: undefined })` removed `message` and `duration` from the stored toast. Fields given as `undefined` are now ignored.
- **`maxToasts` and `exitDelay` were not checked.** `maxToasts: NaN` silently disabled the limit, and `maxToasts: 0` dismissed every toast as it was added. Both options now throw a `RangeError` for bad values, like `duration`.
- **`useToasts` re-subscribed on every render.** The subscribe function was a new closure each render, so React unsubscribed and subscribed again after every change. It is now stable per manager (the test counts one subscription across three changes).

## Why the output is correct

- Default auto-dismiss: a 5000 ms toast is still live at 4999 ms and dismissed at 5000 ms, and it is removed after the 200 ms exit delay (test).
- Pause: a 5000 ms toast paused after 2000 ms keeps 3000 ms; after 10 s of pause it is still live, and it dismisses 3000 ms after resume (test).
- Maximum: with `maxToasts` 2, adding a third dismisses the oldest of the three; with `maxToasts` 1, the first-added toast is dismissed whatever its id (tests).
- Stacking: `top-right` lists `new` before `old`, and `bottom-center` lists `old` before `new`; eleven toasts added in the same millisecond list `toast-11 … toast-1` at the top and `toast-1 … toast-11` at the bottom (tests).
- The React hook re-renders when a toast is added and when one is dismissed (test). The snapshot is cached, so `getToasts()` returns the same array until a change, which `useSyncExternalStore` needs.

## Not Verified

- Browsers other than Chromium, and the hook under strict-mode double rendering.
- Behaviour under React 19.
- Timing accuracy over long periods or on a busy page (real timers were checked for about 2 seconds, with up to about 10 ms of drift; the unit tests use a manual clock, including the stepped wait for durations over 24.8 days).
- The Chromium check was not repeated on the current code.
