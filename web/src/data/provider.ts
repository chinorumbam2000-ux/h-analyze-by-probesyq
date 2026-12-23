import type { AskRegistry, PublishedBundle } from "../ask/types";
import type { AnalyticalAssurance, BuildInfo, Manifest, ProductPage, Registry, SlicePage } from "./types";

/**
 * Where the dashboard gets governed results. Pages depend only on this interface.
 *
 * - StaticSnapshotProvider (Phase 5): reads the pre-generated public snapshot that the
 *   build exports from the dbt/DuckDB pipeline. No backend, no row-level data.
 * - A future LiveAnalyticsProvider would call a thin service over the same governed query
 *   engine (AnalyticsEngine.query) and return the same shapes. It is not built yet.
 */
export interface DashboardDataProvider {
  readonly kind: "static-snapshot" | "live-analytics";
  manifest(): Promise<Manifest>;
  registry(): Promise<Registry>;
  page(product: string): Promise<ProductPage>;
  /** A page re-computed for one filter value (pre-generated and disclosure-audited). */
  slice(path: string): Promise<SlicePage>;
  /** Test counts of the build that produced the site; null when not available (local dev). */
  buildInfo(): Promise<BuildInfo | null>;
  /** Analytical assurance results of the build (ADR-012); null when not available (local dev). */
  assurance(): Promise<AnalyticalAssurance | null>;
  /** Ask H-Analyze: the published intent registry (analytics/ask, ADR-010). */
  askRegistry(): Promise<AskRegistry>;
  /** Ask H-Analyze: evidence objects of one published visual (a path listed by the registry). */
  evidence(path: string): Promise<PublishedBundle>;
}

export class SnapshotError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message);
    this.name = "SnapshotError";
  }
}

type Fetcher = (url: string) => Promise<Response>;

export class StaticSnapshotProvider implements DashboardDataProvider {
  readonly kind = "static-snapshot" as const;
  private cache = new Map<string, Promise<unknown>>();

  constructor(
    private readonly baseUrl: string,
    private readonly fetcher: Fetcher = (u) => fetch(u),
  ) {}

  private get<T>(path: string, optional = false): Promise<T> {
    // Only snapshot-relative paths listed by the export are requested.
    if (!/^[a-z0-9_/.-]+\.json$/i.test(path) || path.includes("..")) {
      return Promise.reject(new SnapshotError("Invalid snapshot path", path));
    }
    let hit = this.cache.get(path) as Promise<T> | undefined;
    if (!hit) {
      hit = this.fetcher(`${this.baseUrl}${path}`).then(async (res) => {
        if (!res.ok) {
          if (optional) return null as T;
          throw new SnapshotError(`Snapshot file unavailable (HTTP ${res.status})`, path);
        }
        return (await res.json()) as T;
      });
      hit.catch(() => this.cache.delete(path));
      this.cache.set(path, hit);
    }
    return hit;
  }

  manifest() {
    return this.get<Manifest>("manifest.json");
  }
  registry() {
    return this.get<Registry>("registry.json");
  }
  page(product: string) {
    return this.get<ProductPage>(`products/${product}.json`);
  }
  slice(path: string) {
    return this.get<SlicePage>(path);
  }
  buildInfo() {
    return this.get<BuildInfo | null>("build_info.json", true).catch(() => null);
  }
  assurance() {
    return this.get<AnalyticalAssurance | null>("analytical_assurance.json", true).catch(() => null);
  }
  askRegistry() {
    return this.get<AskRegistry>("ask/registry.json");
  }
  evidence(path: string) {
    return this.get<PublishedBundle>(path);
  }
}
