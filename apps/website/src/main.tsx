/** Starts the product page (PLAN.md section 15, "The product page"). */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ProductPage } from "./product-page.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ProductPage />
  </StrictMode>,
);
