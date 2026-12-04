/* eslint-disable no-restricted-syntax -- S5a freeze: existing createElement call sites stay; JSX enforced for new files only. */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./styles.css";

/**
 * Application entry point. Mounts the dashboard shell into the root element.
 */
const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("Root element #root was not found");
}

createRoot(rootElement).render(createElement(App));