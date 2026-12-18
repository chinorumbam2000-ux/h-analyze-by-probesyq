import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { DataProvider } from "./data/context";
import { StaticSnapshotProvider } from "./data/provider";
import "./index.css";

const provider = new StaticSnapshotProvider(`${import.meta.env.BASE_URL}data/`);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DataProvider provider={provider}>
      <App />
    </DataProvider>
  </StrictMode>,
);
