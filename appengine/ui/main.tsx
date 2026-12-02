import React from "react";
import ReactDOM from "react-dom/client";
import { AppRoot } from "@dynatrace/strato-components/core";
import { App } from "./app/App";

(globalThis as any).dtVisualRefreshEnabled = true;

const root = ReactDOM.createRoot(document.getElementById("root")!);
root.render(
  <AppRoot>
    <App />
  </AppRoot>,
);
