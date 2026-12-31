import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { toCssVariables } from "@unfurl/renderer";
import "./styles.css";
import { App } from "./ui/features/App.tsx";
import { ErrorBoundary } from "./ui/features/ErrorBoundary.tsx";

// Synchronously seed canonical headless design tokens before first paint
const initialTokens = toCssVariables("dark");
for (const [prop, val] of Object.entries(initialTokens)) {
  document.documentElement.style.setProperty(prop, val);
}

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
