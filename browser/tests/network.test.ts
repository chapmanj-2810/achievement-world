import { afterEach, expect, it, vi } from "vitest";
import { OfflineError } from "../src/errors";
import { connected } from "../src/network";

afterEach(() => vi.unstubAllGlobals());

it("tells a request that couldn't reach its server apart from other failures", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  await expect(connected("/x")).rejects.toBeInstanceOf(OfflineError);
});

it("passes answers through, errors included", async () => {
  vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));
  expect((await connected("/x")).status).toBe(503);
});

it("leaves a cancelled request as it is", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new DOMException("stopped", "AbortError");
  });
  await expect(connected("/x")).rejects.toHaveProperty("name", "AbortError");
});
