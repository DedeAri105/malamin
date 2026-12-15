import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/open-sans";
import "@fontsource/cascadia-mono/400.css";
import "./styles.css";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
