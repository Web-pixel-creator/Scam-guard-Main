import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HERO_MORPH_MS, morphHeroLayout, resetHeroMorphForTests } from "./hero-morph";

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup({ supported = true, wide = true, throws = false } = {}) {
  const dataset: Record<string, string | undefined> = {};
  const finished: Deferred[] = [];
  const morphAtStart: (string | undefined)[] = [];
  const startViewTransition = vi.fn((update: () => void) => {
    if (throws) throw new Error("not now");
    morphAtStart.push(dataset.vpMorph);
    update();
    const done = deferred();
    finished.push(done);
    return {
      ready: Promise.resolve(),
      updateCallbackDone: Promise.resolve(),
      finished: done.promise,
    };
  });
  vi.stubGlobal("document", {
    documentElement: { dataset },
    ...(supported ? { startViewTransition } : {}),
  });
  vi.stubGlobal("window", {
    matchMedia: () => ({ matches: wide }),
    setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  });
  return { dataset, finished, morphAtStart, startViewTransition };
}

describe("hero morph", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHeroMorphForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("switches at once without view transitions", () => {
    const { dataset } = setup({ supported: false });
    const update = vi.fn();
    morphHeroLayout(update);
    expect(update).toHaveBeenCalledOnce();
    expect(dataset.vpMorph).toBeUndefined();
  });

  it("switches at once on narrow screens or with reduced motion", () => {
    const { dataset, startViewTransition } = setup({ wide: false });
    const update = vi.fn();
    morphHeroLayout(update);
    expect(update).toHaveBeenCalledOnce();
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(dataset.vpMorph).toBeUndefined();
  });

  it("names the parts before capture, restores the frame near the end and cleans up", async () => {
    const { dataset, finished, morphAtStart } = setup();
    const update = vi.fn();
    morphHeroLayout(update);
    expect(morphAtStart).toEqual(["bare"]);
    expect(update).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(HERO_MORPH_MS - 100);
    expect(dataset.vpMorph).toBe("bare");
    vi.advanceTimersByTime(40);
    expect(dataset.vpMorph).toBe("on");
    finished[0].resolve();
    await vi.runAllTimersAsync();
    expect(dataset.vpMorph).toBeUndefined();
  });

  it("does not strip a newer morph when an older one settles", async () => {
    const { dataset, finished } = setup();
    morphHeroLayout(() => {});
    morphHeroLayout(() => {});
    finished[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(dataset.vpMorph).toBe("bare");
    vi.advanceTimersByTime(HERO_MORPH_MS);
    expect(dataset.vpMorph).toBe("on");
    finished[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(dataset.vpMorph).toBeUndefined();
  });

  it("still switches when the browser refuses the transition", () => {
    const { dataset } = setup({ throws: true });
    const update = vi.fn();
    morphHeroLayout(update);
    expect(update).toHaveBeenCalledOnce();
    expect(dataset.vpMorph).toBeUndefined();
  });
});
