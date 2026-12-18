import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { captureAdAttribution } from "./lib/adAttribution";

// Before the first render, while the landing URL still carries its utm_* tags.
captureAdAttribution();

createRoot(document.getElementById("root")!).render(<App />);
