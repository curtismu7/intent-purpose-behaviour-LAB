import React from "react";
import { createRoot } from "react-dom/client";
import "./components/JsonPane.css";
import App from "./App.jsx";
import "./styles/standalone-ui.css";
import "./top-menu/top-menu.css";
import "./agent-run/ping-spinner.css";
import "./components/VerifyMark.css";
import "./components/JsonPane.css";
import "./app.css";
import "./playground.css";

createRoot(document.getElementById("root")).render(<App />);
