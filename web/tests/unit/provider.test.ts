import { describe, expect, it, vi } from "vitest";
import { SnapshotError, StaticSnapshotProvider } from "../../src/data/provider";

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("StaticSnapshotProvider", () => {
  it("reads snapshot files under its base URL and caches them", async () => {
    const fetcher = vi.fn((url: string) => json({ url }));
    const p = new StaticSnapshotProvider("/base/data/", fetcher);
    await p.page("ed_flow");
    await p.page("ed_flow");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith("/base/data/products/ed_flow.json");
  });

  it("refuses paths outside the snapshot", async () => {
    const p = new StaticSnapshotProvider("/d/", () => json({}));
    await expect(p.slice("../secret.json")).rejects.toBeInstanceOf(SnapshotError);
    await expect(p.slice("https://x.test/a.json")).rejects.toBeInstanceOf(SnapshotError);
  });

  it("fails clearly when a file is missing, and tolerates a missing build_info and assurance file", async () => {
    const p = new StaticSnapshotProvider("/d/", () => json({}, 404));
    await expect(p.manifest()).rejects.toThrow("HTTP 404");
    await expect(p.buildInfo()).resolves.toBeNull();
    await expect(p.assurance()).resolves.toBeNull();
  });
});
