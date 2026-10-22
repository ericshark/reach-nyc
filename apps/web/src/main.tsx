import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { boot } from "./state/controller.ts";
import { resolvedTheme } from "./ui/theme.ts";
import "./styles/global.css";

document.documentElement.dataset.theme = resolvedTheme();
void boot();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
