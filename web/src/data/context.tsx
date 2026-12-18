import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { DashboardDataProvider } from "./provider";

const ProviderContext = createContext<DashboardDataProvider | null>(null);

export function DataProvider({ provider, children }: { provider: DashboardDataProvider; children: ReactNode }) {
  return <ProviderContext.Provider value={provider}>{children}</ProviderContext.Provider>;
}

export function useProvider(): DashboardDataProvider {
  const p = useContext(ProviderContext);
  if (!p) throw new Error("DataProvider missing");
  return p;
}

export type Async<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: Error };

/** Load with the provider; `key` changes re-run the load. */
export function useLoad<T>(load: (p: DashboardDataProvider) => Promise<T>, key: string): Async<T> {
  const provider = useProvider();
  const [state, setState] = useState<{ key: string; value: Async<T> }>({ key, value: { status: "loading" } });
  useEffect(() => {
    let live = true;
    load(provider).then(
      (data) => live && setState({ key, value: { status: "ready", data } }),
      (error: Error) => live && setState({ key, value: { status: "error", error } }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, key]);
  return state.key === key ? state.value : { status: "loading" };
}
