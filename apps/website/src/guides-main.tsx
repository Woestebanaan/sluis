/** Starts the guides (PLAN.md section 15, "The product page"). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Guides } from "./guides.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Guides />
  </StrictMode>,
);
