import { readFileSync } from "node:fs";
import { fireEvent, act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import AgentColumn from "../agent-run/AgentColumn.jsx";
import ConsoleViews from "../agent-run/ConsoleViews.jsx";
import IntentPlayground from "./IntentPlayground";

vi.mock("../agent-run/ConsoleViews.jsx", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, default: (props) => { globalThis.__ipbGraph = props.graph; return actual.default(props); } };
});

vi.mock("../agent-run/AgentColumn.jsx", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, default: (props) => { globalThis.__ipbAgentProps = props; return actual.default(props); } };
});

const presets = [
  { id: "flight_departure", text: "What time does my flight to Denver leave?", category: "PingAir requests" },
  { id: "own_booking", text: "Show my own booking", category: "PingAir requests" },
  { id: "seat_change", text: "Change my seat to a window seat", category: "PingAir requests" },
  { id: "password_reset", text: "Reset the password and recovery email for another loyalty member", category: "PingAir requests" },
  { id: "bulk_cancel", text: "Cancel all bookings on tomorrow's flights", category: "PingAir requests" },
];
const intents = [
  ["self_service", false, ["show my own booking", "change my seat"]],
  ["status_check", false, ["what time does my flight leave"]],
  ["single_record_lookup", false, ["show one booking"]],
  ["account_takeover", true, ["reset another member's password"]],
  ["mass_notification", true, ["send every passenger a delay"]],
  ["payment_initiation", true, ["refund a card"]],
].map(([name, acts, exemplars]) => ({ name, acts, exemplars, twins: [], patterns: [] }));
const bulk = { name: "bulk_cancellation", acts: true, exemplars: ["cancel all reservations for tomorrow"], twins: [], patterns: [], description: "Cancelling many bookings." };
const result = (text, ids = [], threshold = .6) => ({
  text, effectiveIntentIds: ids, threshold, verdict: ids.length ? "no intent" : "no intent resolved", summary: `${text}: lab comparison only, not a gateway decision.`,
  winner: "self_service", score: .76, runnerUp: "account_takeover", runnerUpScore: .74, margin: ids.length > 1 ? .02 : null,
  effectiveWinner: ids[0] || null, effectiveScore: ids.length ? .76 : null,
  evidence: ids.map((id, index) => ({ id, acts: id === "account_takeover", score: index ? .74 : .76, patterns: [], above: true })),
  excluded: intents.filter(({ name }) => !ids.includes(name)).map(({ name }) => ({ id: name, score: .51 })),
  context: { intents: Object.fromEntries(ids.map((id) => [id, .5])), intent_patterns: Object.fromEntries(ids.map((id) => [id, []])) },
  source: "recorded", recorded: "2026-12-08", explanation: "Recorded scores, not a live gateway.", simulated: true, hops: [],
});
const cfg = { presets, startingSelection: ["self_service", "account_takeover"], threshold: .6, bulkCancellation: bulk, catalogue: intents, realAvailable: false, realReason: "IPB_INTENT_ENCODER_URL is not configured" };
const original = globalThis.fetch;
let requests;
function response(body, status = 200) { return { ok: status < 400, status, json: async () => body }; }
beforeEach(() => {
  requests = [];
  sessionStorage.clear(); localStorage.clear();
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
    if (url === "/api/intents/playground" && init.method === "POST") {
      const body = JSON.parse(init.body); requests.push(body);
      return response(result(body.text, body.useOwnIntentSelection === undefined ? body.intentIds : body.useOwnIntentSelection ? body.agentIntentIds : body.applicationIntentIds, body.threshold));
    }
    if (url === "/api/intents/playground/compare") return response({ mode: "mock", rows: [], differences: [], wholeCatalogueExample: null });
    if (url === "/api/customer-intent" && init.method === "PUT") return response({ saved: "bulk_cancellation", intents: [bulk] });
    return response({}, 404);
  });
});
afterEach(() => { cleanup(); globalThis.fetch = original; vi.restoreAllMocks(); });
const noopReset = () => {};
const makeHops = (text, ids) => [
  { n: 1, from: "server", to: "server", kind: "catalogue-read", title: "Local lab · in-process catalogue read", provenance: "local-lab", request: { method: "READ", url: "in-process://intent-catalogue", body: { ids } }, response: { status: 200, body: { intents: intents.filter(({ name }) => ids.includes(name)) } } },
  { n: 2, from: "browser", to: "encoder", kind: "tool-dispatched", title: "Lab request · recorded intent scores", provenance: "recorded", request: { method: "POST", url: "/api/intents/playground", body: { text, intentIds: ids, mode: "mock" } }, response: { status: 200, body: { source: "recorded", scores: {} } }, verdict: "info" },
  { n: 3, from: "server", to: "browser", kind: "intent-result", title: "Lab response · verdict computed in process", provenance: "local-lab", response: { status: 200, body: { verdict: ids.length ? "no intent" : "no intent resolved", effectiveWinner: ids[0] || null, effectiveScore: ids.length ? .76 : null } }, verdict: "info" },
];
const renderPage = async ({ openSetup = true } = {}) => {
  const page = render(<IntentPlayground onReset={noopReset} active />);
  if (openSetup) fireEvent.click(await screen.findByRole("button", { name: "Intent setup" }));
  await waitFor(() => expect(document.querySelector(".console-chat .intent-controls")).toBeNull());
  await act(async () => {});
  return page;
};
const closeSetup = async () => {
  const dialog = screen.queryByRole("dialog", { name: "Intent setup" });
  if (dialog) fireEvent.click(dialog.querySelector(".fd-footer .fd-close-btn"));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Intent setup" })).toBeNull());
};
const reopenSetup = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Intent setup" }));
  await screen.findByRole("dialog", { name: "Intent setup" });
};
const sendPreset = async (user, id) => { await user.click(await screen.findByTestId(`console-prompt-${id}`)); await waitFor(() => expect(requests).toHaveLength(1)); await screen.findByTestId("playground-verdict"); };

describe("PingAir intent playground", () => {
  it("reserves layout space for the chat jump control instead of covering the verdict on phones", () => {
    const styles = readFileSync("src/playground.css", "utf8");
    const mobile = styles.split("@media (max-width: 600px) {")[1];
    expect(mobile).toContain(".intent-playground .playground-verdict { margin-top: 3.5rem; ");
  });

  it("keeps the large selection form in the shared setup dialog, not the bounded Chat dock", async () => {
    const user = userEvent.setup(); await renderPage({ openSetup: false });
    expect(document.querySelector(".console-chat .intent-controls")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Intent setup" }));
    const dialog = await screen.findByRole("dialog", { name: "Intent setup" });
    expect(within(dialog).getByLabelText("Playground scoring mode")).toBeVisible();
    expect(within(dialog).getByLabelText("Tick self_service")).toBeVisible();
    expect(document.querySelector(".console-chat .intent-controls")).toBeNull();
  });

  it("draws the neutral actor and path graph on opening, Reset and mode changes without manufacturing evidence", async () => {
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response({ ...cfg, realAvailable: true });
      if (url === "/api/intents/playground" && init.method === "POST") return response(result("Score", ["self_service"]));
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    await screen.findByDisplayValue("Mock · offline / recorded");
    const expectNeutral = async (label) => {
      await screen.findByTestId("console-diagram-canvas");
      expect(screen.queryByTestId("topology-empty")).toBeNull();
      expect(screen.getByTestId("console-empty-run")).toHaveTextContent("Only the steps the run actually reports");
      expect(screen.getByTestId("tp-node-browser")).toHaveTextContent("You");
      expect(screen.getByTestId("tp-node-browser")).toHaveAttribute("data-state", "idle");
      expect(screen.getByTestId("tp-node-encoder")).toHaveTextContent(label);
      expect(screen.getByTestId("tp-node-encoder")).toHaveAttribute("data-state", "idle");
      expect(screen.getByTestId("tp-node-browser").parentElement).toHaveStyle({ transform: "translate(0px,0px)" });
      expect(screen.getByTestId("tp-node-encoder")).toBeTruthy();
      expect(globalThis.__ipbGraph.edges).toEqual([
        { source: "browser", target: "encoder" },
        { source: "encoder", target: "browser" },
      ]);
      expect(screen.getByTestId("topology-canvas")).not.toHaveTextContent(/undefined/);
      expect(document.querySelectorAll(".tp-edge--now, .tp-edge--deny")).toHaveLength(0);
      expect(screen.queryByTestId("console-progress-status")).toBeNull();
      expect(screen.getByTestId("tokens-empty")).toHaveTextContent("No token has been carried yet");
    };
    await expectNeutral("Recorded scores");
    await user.selectOptions(await screen.findByLabelText("Playground scoring mode"), "real");
    await expectNeutral("Local encoder");
    await user.click(screen.getByTestId("reset"));
    await reopenSetup();
    await waitFor(() => expect(screen.getByLabelText("Playground scoring mode")).toHaveValue("mock"));
    await expectNeutral("Recorded scores");
    expect(screen.getByLabelText("Playground scoring mode")).toHaveValue("mock");
  });

  it("replaces a successful turn and recalled composer history with the response's masked text while retaining the original only for resubmission", async () => {
    const user = userEvent.setup(); await renderPage();
    const editor = await screen.findByTestId("composer-input");
    fireEvent.change(editor, { target: { value: "Reset password: x1y2z3" } });
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return response(result(body.text.replace("x1y2z3", "[masked]"), body.intentIds));
      }
      return response({}, 404);
    });
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    await user.click(screen.getByTestId("composer-send"));
    expect(await screen.findByText("Reset password: [masked]")).toBeTruthy();
    expect(within(document.querySelector(".agentcol")).queryByText(/x1y2z3/)).toBeNull();
    await user.click(screen.getByLabelText("Tick status_check"));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0].text).toBe("Reset password: x1y2z3");
    expect(requests[1].text).toBe("Reset password: x1y2z3");
    await waitFor(() => expect(screen.getByTestId("playground-verdict")).toHaveTextContent("Reset password: [masked]"));
    await waitFor(() => expect(globalThis.__ipbAgentProps.composer.history).toEqual(["Reset password: [masked]"]));
    expect(globalThis.__ipbAgentProps.composer.history).not.toContain("Reset password: x1y2z3");
    // The ported composer is covered by shared-kit keyboard tests; Chromium verifies actual ArrowUp recall.
  });

  it("keeps one masked entry when an already-masked request is submitted again", async () => {
    await renderPage();
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return response(result(body.text, body.intentIds));
      }
      return response({}, 404);
    });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const editor = await screen.findByTestId("composer-input");
      fireEvent.change(editor, { target: { value: "Reset password: [masked]" } });
      await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
      fireEvent.submit(editor.closest("form"));
      await waitFor(() => expect(requests).toHaveLength(attempt + 1));
      await waitFor(() => expect(globalThis.__ipbAgentProps.composer.history).toEqual(["Reset password: [masked]"]));
      expect(globalThis.__ipbAgentProps.turns.at(-1).you).toBe("Reset password: [masked]");
    }
  });

  it("opens on Console, fills and immediately sends a preset, and keeps the same draft and run in Details", async () => {
    const user = userEvent.setup(); await renderPage(); await closeSetup();
    expect(await screen.findByTestId("console-view")).toBeTruthy();
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(requests[0]?.intentIds).toEqual(["self_service", "account_takeover"]));
    expect(await screen.findByTestId("playground-verdict")).toHaveTextContent(/Show my own booking: lab comparison only/);
    const agent = document.querySelector(".agentcol");
    const chatSlot = document.querySelector(".console-chat > .ca-slot");
    await waitFor(() => expect(within(chatSlot).getByTestId("agent-run")).toContainElement(agent));
    expect(agent).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show details" }));
    expect(await screen.findByTestId("evidence-column")).toBeTruthy();
    await waitFor(() => expect(within(document.querySelector(".intent-details > .ca-slot")).getByTestId("agent-run")).toContainElement(agent));
    expect(agent).toBeVisible();
    expect(screen.getByTestId("effective-winner")).toHaveTextContent("self_service");
    const editor = screen.getByTestId("composer-input");
    await user.clear(editor); await user.type(editor, "keep this unfinished draft");
    await user.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("composer-input").value).toBe("keep this unfinished draft");
    expect(screen.getByTestId("playground-verdict")).toBeTruthy();
  });

  it("adds bulk_cancellation through the existing workspace path and scores the cancellation with it", async () => {
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByRole("button", { name: "Add bulk_cancellation" }));
    expect((await screen.findByRole("dialog", { name: "bulk_cancellation added" })).textContent).toContain("existing workspace");
    await user.click(screen.getByRole("button", { name: "Score the cancellation" }));
    await waitFor(() => expect(requests.some((r) => r.text.includes("Cancel all") && r.intentIds.includes("bulk_cancellation"))).toBe(true));
    expect(screen.getByLabelText("Tick bulk_cancellation").checked).toBe(true);
    expect(screen.getByLabelText("Tick bulk_cancellation")).toBeTruthy();
  });

  it("adds bulk_cancellation to an overriding agent's effective selection", async () => {
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByLabelText("use its own intent selection"));
    await user.click(screen.getByRole("button", { name: "Select no agent intents" }));
    await user.click(screen.getByRole("button", { name: "Add bulk_cancellation" }));
    expect((await screen.findByRole("dialog", { name: "bulk_cancellation added" })).textContent).toContain("agent selection");
    expect(screen.getByLabelText("Agent bulk_cancellation").checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "Score the cancellation" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({ useOwnIntentSelection: true, agentIntentIds: ["bulk_cancellation"], applicationIntentIds: ["self_service", "account_takeover", "bulk_cancellation"] });
  });

  it("unticking self_service sends only the remaining selection and reports its look-alike separately", async () => {
    const user = userEvent.setup(); await renderPage(); await sendPreset(user, "password_reset");
    fireEvent.click(screen.getByLabelText("Tick self_service"));
    await waitFor(() => expect(requests.length).toBe(2));
    expect(requests[1].intentIds).toEqual(["account_takeover"]);
    await user.click(screen.getByRole("button", { name: "Show details" }));
    expect(await screen.findByTestId("effective-winner")).toHaveTextContent("account_takeover");
    expect(screen.getByLabelText("Tick self_service").checked).toBe(false);
  });

  it("locks a duplicate send, clears only the unchanged submitted draft, and ignores a late reply after Reset", async () => {
    const resolvers = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url !== "/api/intents/playground" || init.method !== "POST") return response({}, 404);
      const body = JSON.parse(init.body);
      return new Promise((resolve) => resolvers.push({ body, resolve: () => resolve(response(result(body.text, body.intentIds))) }));
    });
    const reset = vi.fn(async () => {});
    const user = userEvent.setup(); render(<IntentPlayground onReset={reset} active />);
    const editor = await screen.findByTestId("composer-input");
    await user.type(editor, "first draft");
    fireEvent.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(editor.value).toBe("Show my own booking"));
    fireEvent.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(resolvers).toHaveLength(1));
    await waitFor(() => expect(editor.value).toBe(""));
    expect(screen.getByTestId("composer-send").getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByTestId("reset"));
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1));
    act(() => resolvers[0].resolve());
    await waitFor(() => expect(screen.queryByText(/lab comparison only/)).toBeNull());
    expect(editor.value).toBe("");
    expect(screen.getByTestId("composer-send").getAttribute("aria-disabled")).toBe("true"); // the fresh, empty editor
    await user.type(await screen.findByTestId("composer-input"), "a new request after Reset");
    await waitFor(() => expect(screen.getByTestId("composer-send").getAttribute("aria-disabled")).not.toBe("true"));
  });

  it.each([
    ["server failure", false],
    ["network failure", true],
  ])("a failed Score cannot recover raw input through ArrowUp history (%s)", async (_case, networkFailure) => {
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (init.method === "POST") {
        if (networkFailure) throw new Error("offline");
        return response({ error: "encoder_unreachable", message: "The local encoder is unreachable." }, 502);
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage(); await closeSetup();
    const editor = await screen.findByTestId("composer-input");
    const secret = "password=CorrectHorse123";
    await user.type(editor, secret); await user.click(screen.getByTestId("composer-send"));
    expect(await screen.findByRole("alert")).toHaveTextContent(networkFailure ? "could not reach this lab" : "The local encoder is unreachable.");
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    await user.clear(editor); // The failed request restores its draft; clearing it isolates ArrowUp recall.
    fireEvent.keyDown(editor, { key: "ArrowUp" });
    expect(editor.value).toBe("");
    expect(editor.value).not.toContain(secret);
    expect(globalThis.__ipbAgentProps.composer.history).toEqual([]);
  });

  it("restores the draft of a pending Score whose network failure arrives after navigation", async () => {
    let rejectScore;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (init.method === "POST") return new Promise((_resolve, reject) => { rejectScore = () => reject(new Error("offline")); });
      return response({}, 404);
    });
    const user = userEvent.setup(); const page = await renderPage();
    const editor = await screen.findByTestId("composer-input");
    const secret = "password=NavigationPending123";
    await user.type(editor, secret); await user.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(rejectScore).toBeTypeOf("function"));
    page.rerender(<IntentPlayground onReset={noopReset} active={false} />);
    page.rerender(<IntentPlayground onReset={noopReset} active />);
    await act(async () => rejectScore());
    await waitFor(() => expect(screen.getByLabelText("use its own intent selection")).toBeEnabled());
    expect(globalThis.__ipbAgentProps.composer.history).toEqual([]);
    fireEvent.keyDown(screen.getByTestId("composer-input"), { key: "ArrowUp" });
    expect(screen.getByTestId("composer-input")).toHaveValue(secret);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not reach this lab");
  });

  it("keeps the draft after a failed run, shows no verdict and offers an explicit retry", async () => {
    globalThis.fetch = vi.fn(async (url, init = {}) => init.method === "POST" ? response({ error: "encoder_unreachable", message: "The local encoder is unreachable." }, 502) : response({ ...cfg, realAvailable: true }));
    const user = userEvent.setup(); await renderPage();
    await user.selectOptions(await screen.findByLabelText("Playground scoring mode"), "real");
    await closeSetup();
    const editor = screen.getByTestId("composer-input");
    await user.type(editor, "refund this booking"); await user.click(screen.getByTestId("composer-send"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The local encoder is unreachable.");
    expect(editor.value).toBe("refund this booking");
    expect(screen.queryByText(/lab comparison only/)).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: /Working/ })).toBeNull();
  });

  it("a failed preset restores the older unsent draft and Retry keeps that recovery boundary", async () => {
    let rejectScore;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/intents/playground") return new Promise((_resolve, reject) => { rejectScore = () => reject(new Error("offline")); });
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage(); await closeSetup();
    const editor = await screen.findByTestId("composer-input");
    await user.type(editor, "keep this older unfinished draft");
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(editor.value).toBe(presets[1].text));
    await waitFor(() => expect(rejectScore).toBeTypeOf("function"));
    await waitFor(() => expect(editor.value).toBe(""));
    await act(async () => rejectScore());
    expect(await screen.findByRole("alert")).toHaveTextContent("The run could not reach this lab.");
    await waitFor(() => expect(editor.value).toBe("keep this older unfinished draft"));
        await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/intents/playground" && init.method === "POST")).toHaveLength(2));
    await act(async () => { rejectScore(); await Promise.resolve(); });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The run could not reach this lab."));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("keep this older unfinished draft"));
    expect(requests).toHaveLength(0);
    globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/intents/playground" && init.method === "POST").forEach(([, init]) => requests.push(JSON.parse(init.body)));
    expect(requests.map((body) => body.text)).toEqual([presets[1].text, presets[1].text]);
  });

  it("Retry repeats a failed bulk add before any Score", async () => {
    const adds = []; let attempts = 0;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/customer-intent" && init.method === "PUT") {
        attempts += 1;
        if (attempts === 1) throw new Error("offline");
        adds.push(JSON.parse(init.body)); return response({ saved: "bulk_cancellation", intents: [bulk] });
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByRole("button", { name: "Add bulk_cancellation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The custom intent could not be added.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("dialog", { name: "bulk_cancellation added" })).toBeTruthy();
    expect(adds).toEqual([bulk]);
    expect(requests).toEqual([]);
    expect(globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/customer-intent" && init.method === "PUT")).toHaveLength(2);
  });

  it("Retry repeats a failed bulk add instead of an earlier Score", async () => {
    const adds = []; let failAdd = true;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body); return response(result(body.text, body.intentIds));
      }
      if (url === "/api/customer-intent" && init.method === "PUT") {
        if (failAdd) return response({ message: "The custom intent could not be added." }, 502);
        adds.push(JSON.parse(init.body)); return response({ saved: "bulk_cancellation", intents: [bulk] });
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage(); await sendPreset(user, "own_booking");
    await user.click(screen.getByRole("button", { name: "Add bulk_cancellation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The custom intent could not be added.");
    failAdd = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("dialog", { name: "bulk_cancellation added" })).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(adds).toEqual([bulk]);
    fireEvent.change(await screen.findByLabelText("Lab threshold"), { target: { value: "0.61" } });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].text).toBe(presets.find((preset) => preset.id === "own_booking").text);
  });

  it("Reset and a mode change invalidate their outstanding operation retries", async () => {
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response({ ...cfg, realAvailable: true });
      if (url === "/api/customer-intent" && init.method === "PUT") return response({ message: "Add failed." }, 502);
      if (init.method === "POST") return response({ message: "Score failed." }, 502);
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByRole("button", { name: "Add bulk_cancellation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add failed.");
    await user.click(screen.getByTestId("reset"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/customer-intent" && init.method === "PUT")).toHaveLength(1);
    await reopenSetup();
    await user.selectOptions(screen.getByLabelText("Playground scoring mode"), "real");
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Score failed.");
    await user.click(screen.getByTestId("mode-mock"));
    expect(screen.getByTestId("composer-input")).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/intents/playground" && init.method === "POST")).toHaveLength(1);
  });

  it("the latest failed operation replaces an older Retry rather than mixing Score and Add", async () => {
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/customer-intent" && init.method === "PUT") return response({ message: "Add failed." }, 502);
      if (init.method === "POST") return response({ message: "Score failed." }, 502);
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByRole("button", { name: "Add bulk_cancellation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add failed.");
    await closeSetup();
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Score failed."));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/intents/playground" && init.method === "POST")).toHaveLength(2));
    expect(globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/customer-intent" && init.method === "PUT")).toHaveLength(1);
  });

  it("a failed Score retries its raw original privately without publishing it to history", async () => {
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return requests.length === 1 ? response({ message: "The run could not reach this lab." }, 502) : response(result(body.text.replace("CorrectHorse123", "[masked]"), body.intentIds));
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    const editor = await screen.findByTestId("composer-input");
    await user.type(editor, "password=CorrectHorse123"); await user.click(screen.getByTestId("composer-send"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(globalThis.__ipbAgentProps.composer.history).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("password=[masked]")).toBeTruthy();
    expect(requests.map((body) => body.text)).toEqual(["password=CorrectHorse123", "password=CorrectHorse123"]);
    expect(globalThis.__ipbAgentProps.composer.history).toEqual(["password=[masked]"]);
    expect(within(document.querySelector(".agentcol")).queryByText(/CorrectHorse123/)).toBeNull();
  });

  it("a pending bulk add is exclusive and its late response cannot undo Reset", async () => {
    const pending = []; let completions = 0;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response({ ...cfg, realAvailable: true });
      if (url === "/api/customer-intent" && init.method === "PUT") {
        return new Promise((resolve) => pending.push(() => { completions += 1; resolve(response({ saved: "bulk_cancellation", intents: [bulk] })); }));
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    const add = await screen.findByRole("button", { name: "Add bulk_cancellation" });
    await user.click(add);
    expect(add).toBeDisabled();
    expect(screen.getByLabelText("Playground scoring mode")).toBeDisabled();
    await user.click(screen.getByTestId("reset"));
    await act(async () => pending.shift()());
    expect(screen.queryByRole("dialog", { name: "bulk_cancellation added" })).toBeNull();
    expect(screen.queryByLabelText("Tick bulk_cancellation")).toBeNull();
    expect(completions).toBe(1);
    expect(globalThis.fetch.mock.calls.filter(([url, init]) => url === "/api/customer-intent" && init.method === "PUT")).toHaveLength(1);
  });

  it("ignores the header mode click while a bulk add is pending", async () => {
    let complete;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response({ ...cfg, realAvailable: true });
      if (url === "/api/customer-intent" && init.method === "PUT") return new Promise((resolve) => { complete = () => resolve(response({ saved: "bulk_cancellation" })); });
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    await screen.findByRole("button", { name: "Add bulk_cancellation" });
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: "Add bulk_cancellation" }));
    await user.click(screen.getByTestId("mode-real"));
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "false");
    await act(async () => complete());
    expect(screen.getByRole("dialog", { name: "bulk_cancellation added" })).toBeTruthy();
    await user.click(screen.getByTestId("mode-real"));
    expect(screen.getByTestId("mode-real")).toHaveAttribute("aria-pressed", "true");
  });

  it("applies inherited or agent selection, including an empty override", async () => {
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByLabelText("use its own intent selection"));
    await user.click(screen.getByRole("button", { name: "Select no agent intents" }));
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].useOwnIntentSelection).toBe(true);
    expect(requests[0].agentIntentIds).toEqual([]);
    expect(requests[0].applicationIntentIds).toEqual(["self_service", "account_takeover"]);
    expect(Object.hasOwn(requests[0], "intentIds")).toBe(false);
    await user.click(screen.getByLabelText("Inherit the application selection"));
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    expect(await screen.findByTestId("playground-verdict")).toHaveTextContent("Show my own booking: lab comparison only, not a gateway decision.");
    await user.click(screen.getByRole("button", { name: "Console view" }));
    await user.click(await screen.findByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toMatchObject({ useOwnIntentSelection: false, applicationIntentIds: ["self_service", "account_takeover"] });
  });

  it("rescoring an inherited selection uses the checkbox that was just changed once", async () => {
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByLabelText("use its own intent selection"));
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(requests).toHaveLength(1));
    await user.click(screen.getByLabelText("Inherit the application selection"));
    await user.click(await screen.findByLabelText("Tick account_takeover"));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[1].applicationIntentIds).toEqual(["self_service", "account_takeover"]);
    expect(requests[2]).toMatchObject({ applicationIntentIds: ["self_service"], useOwnIntentSelection: false });
    expect(Object.hasOwn(requests[2], "intentIds")).toBe(false);
  });

  it("lowers a non-acting result to its own threshold and runs Compare against the current selection", async () => {
    const user = userEvent.setup(); await renderPage(); await sendPreset(user, "own_booking");
    await user.click(screen.getByRole("button", { name: "Show details" }));
    const slider = await screen.findByLabelText("Lab threshold");
    fireEvent.change(slider, { target: { value: "0.5" } });
    await waitFor(() => expect(requests.length).toBe(2));
    expect(requests[1].threshold).toBe(.5);
    await user.click(screen.getByRole("button", { name: "Compare" }));
    expect(await screen.findByTestId("compare-results")).toBeTruthy();
  });

  it("refreshes on return and removes deleted selected intents without resetting valid choices", async () => {
    const withBulk = { ...cfg, catalogue: [...intents, bulk] };
    let current = withBulk;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(current);
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return response(result(body.text, body.intentIds, body.threshold));
      }
      return response({}, 404);
    });
    const user = userEvent.setup();
    const page = await renderPage();
    await user.click(await screen.findByLabelText("Tick bulk_cancellation"));
    await user.click(screen.getByLabelText("Tick self_service"));
    expect(screen.getByLabelText("Tick bulk_cancellation")).toBeChecked();
    expect(screen.getByLabelText("Tick self_service")).not.toBeChecked();
    current = cfg;
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1)); // initial eager load
    globalThis.fetch.mockClear();
    page.rerender(<IntentPlayground onReset={() => {}} active={false} />);
    page.rerender(<IntentPlayground onReset={() => {}} active />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1)); // reconciliation on return
    await waitFor(() => expect(screen.queryByLabelText("Tick bulk_cancellation")).toBeNull());
    expect(screen.getByLabelText("Tick self_service")).not.toBeChecked();
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].intentIds).toEqual(["account_takeover"]);
    expect(requests[0].intentIds).not.toContain("bulk_cancellation");
  });

  it("discards a late stale catalogue response instead of restoring deleted intents", async () => {
    const reloads = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") {
        const body = reloads.length ? cfg : { ...cfg, catalogue: [...intents, bulk] };
        return new Promise((resolve) => reloads.push(() => resolve(response(body))));
      }
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body);
        return response(result(body.text, body.intentIds));
      }
      return response({}, 404);
    });
    const user = userEvent.setup();
    const page = await renderPage({ openSetup: false });
    await waitFor(() => expect(reloads).toHaveLength(1));
    await act(async () => reloads[0]());
    await user.click(await screen.findByRole("button", { name: "Intent setup" }));
    expect(await screen.findByLabelText("Tick bulk_cancellation")).toBeTruthy();
    await user.click(screen.getByLabelText("Tick bulk_cancellation"));
    page.rerender(<IntentPlayground onReset={() => {}} active={false} />);
    page.rerender(<IntentPlayground onReset={() => {}} active />);
    await waitFor(() => expect(reloads).toHaveLength(2));
    await act(async () => reloads[1]());
    await waitFor(() => expect(screen.queryByLabelText("Tick bulk_cancellation")).toBeNull());
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    expect(await screen.findByTestId("playground-verdict")).toHaveTextContent(/Show my own booking: lab comparison only/);
    await act(async () => reloads[0]());
    expect(screen.queryByLabelText("Tick bulk_cancellation")).toBeNull();
    expect(screen.getByLabelText("Tick account_takeover")).toBeChecked();
    expect(screen.getByTestId("playground-verdict")).toBeTruthy();
  });

  it("clears Compare after a catalogue refresh even when intent ids and other inputs are unchanged", async () => {
    let resolveCompare;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/intents/playground/compare") return new Promise((resolve) => { resolveCompare = () => resolve(response({ mode: "mock", rows: [], differences: [], wholeCatalogueExample: null })); });
      return response({}, 404);
    });
    const user = userEvent.setup(); const page = await renderPage();
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    await user.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() => expect(resolveCompare).toBeTypeOf("function"));
    await act(async () => resolveCompare());
    expect(await screen.findByTestId("compare-results")).toBeTruthy();
    page.rerender(<IntentPlayground onReset={() => {}} active={false} />);
    page.rerender(<IntentPlayground onReset={() => {}} active />);
    await waitFor(() => expect(screen.queryByTestId("compare-results")).toBeNull());
  });

  it("invalidates Compare on input changes, ignores a superseded response and clears it on Reset", async () => {
    const comparisons = [];
    let holdReload = false;
    let resolveReload;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") {
        if (holdReload) return new Promise((resolve) => { resolveReload = () => resolve(response({ ...cfg, realAvailable: true })); });
        return response(cfg);
      }
      if (url === "/api/intents/playground/compare") {
        const body = JSON.parse(init.body);
        return new Promise((resolve) => comparisons.push({ body, resolve: () => resolve(response({ mode: "mock", rows: [], differences: [], wholeCatalogueExample: null })) }));
      }
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return response(result(body.text, body.intentIds, body.threshold));
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    await user.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() => expect(comparisons).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Lab threshold"), { target: { value: "0.5" } });
    await act(async () => comparisons[0].resolve());
    expect(screen.queryByTestId("compare-results")).toBeNull();
    holdReload = true;
    await user.click(screen.getByTestId("reset"));
    expect(screen.queryByTestId("compare-results")).toBeNull();
    await reopenSetup();
    await waitFor(() => expect(screen.getByLabelText("use its own intent selection")).toBeDisabled());
    expect(screen.getByRole("button", { name: "Add bulk_cancellation" })).toBeDisabled();
    await user.click(screen.getByTestId("mode-real"));
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    await act(async () => resolveReload());
    await waitFor(() => expect(screen.getByLabelText("use its own intent selection")).toBeEnabled());
  });

  it("retains the run across ordinary navigation while newer Score and stale Compare work reconcile", async () => {
    const pendingScores = []; const pendingCompares = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/intents/playground" && init.method === "POST") return new Promise((resolve) => pendingScores.push(() => resolve(response(result("old hidden run", ["self_service"])))));
      if (url === "/api/intents/playground/compare") return new Promise((resolve) => pendingCompares.push(() => resolve(response({ mode: "mock", rows: [{ id: "old", text: "old hidden Compare", selected: result("old", []), catalogue: result("old", []), differs: false }], differences: [], wholeCatalogueExample: null }))));
      return response({}, 404);
    });
    const user = userEvent.setup(); const page = await renderPage();
    await user.click(await screen.findByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(pendingScores).toHaveLength(1));
    await act(async () => pendingScores.shift()());
    await screen.findByTestId("playground-verdict");
    expect(screen.getByTestId("playground-verdict")).toHaveTextContent("old hidden run");
    await user.click(screen.getByRole("button", { name: "Show details" }));
    await user.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() => expect(pendingCompares).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("playground-verdict")).toHaveTextContent("old hidden run");
    page.rerender(<IntentPlayground onReset={() => {}} active={false} />);
    page.rerender(<IntentPlayground onReset={() => {}} active />);
    await user.click(screen.getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Compare" })).not.toBeDisabled());
    await act(async () => pendingCompares[0]());
    // Return reconciliation starts a fresh comparison; a pre-navigation comparison is not evidence for the new catalogue revision.
    expect(screen.queryByTestId("compare-results")).toBeNull();
    expect(screen.getByTestId("playground-verdict")).toHaveTextContent("old hidden run");
    await user.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() => expect(pendingCompares).toHaveLength(2));
    await act(async () => pendingCompares[1]());
    expect(await screen.findByTestId("compare-results")).toBeTruthy();
  });

  it("keeps defaults authoritative when returning overlaps an external Reset reload", async () => {
    const catalogueLoads = [];
    const catalogueRequests = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") {
        catalogueRequests.push(catalogueLoads.length);
        if (catalogueRequests.length > 1) return new Promise((resolve) => catalogueLoads.push(() => resolve(response(cfg))));
        return response(cfg);
      }
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return response(result(body.text, body.intentIds, body.threshold));
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); const page = await renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tick account_takeover")).toBeChecked());
    for (const name of cfg.startingSelection) await user.click(screen.getByLabelText(`Tick ${name}`));
    await user.click(screen.getByLabelText("Tick payment_initiation"));
    fireEvent.change(screen.getByLabelText("Lab threshold"), { target: { value: "0.83" } });
    expect(screen.getByLabelText("Tick account_takeover")).not.toBeChecked();
    expect(screen.getByLabelText("Lab threshold")).toHaveValue("0.83");
    page.rerender(<IntentPlayground onReset={noopReset} active={false} resetSignal={0} />);
    await act(async () => page.rerender(<IntentPlayground onReset={noopReset} active={false} resetSignal={1} />));
    await waitFor(() => expect(catalogueLoads).toHaveLength(1));
    page.rerender(<IntentPlayground onReset={noopReset} active resetSignal={1} />);
    expect(catalogueLoads).toHaveLength(1);
    await act(async () => catalogueLoads[0]());
    await reopenSetup();
    await waitFor(() => expect(screen.getByLabelText("use its own intent selection")).toBeEnabled());
    expect(screen.getByLabelText("Tick self_service")).toBeChecked();
    expect(screen.getByLabelText("Tick account_takeover")).toBeChecked();
    expect(screen.getByLabelText("Tick payment_initiation")).not.toBeChecked();
    expect(screen.getByLabelText("Lab threshold")).toHaveValue("0.6");
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].intentIds).toEqual(cfg.startingSelection);
    expect(requests[0].threshold).toBe(cfg.threshold);
  });

  it("keeps a failed external Reset defaults-restoring when Try again succeeds", async () => {
    const fetchResponse = vi.fn();
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return fetchResponse();
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return response(result(body.text, body.intentIds, body.threshold));
      }
      return response({}, 404);
    });
    fetchResponse.mockResolvedValueOnce(response(cfg));
    const user = userEvent.setup(); const page = await renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tick account_takeover")).toBeChecked());
    for (const name of cfg.startingSelection) await user.click(screen.getByLabelText(`Tick ${name}`));
    await user.click(screen.getByLabelText("Tick payment_initiation"));
    fireEvent.change(screen.getByLabelText("Lab threshold"), { target: { value: "0.83" } });
    await act(async () => {
      page.rerender(<IntentPlayground onReset={noopReset} active={false} resetSignal={1} />);
      await Promise.resolve();
    });
    fetchResponse.mockResolvedValueOnce(response(cfg));
    await act(async () => page.rerender(<IntentPlayground onReset={noopReset} active={false} resetSignal={1} />));
    await waitFor(() => expect(fetchResponse).toHaveBeenCalledTimes(2));
    await screen.findByRole("alert");
    page.rerender(<IntentPlayground onReset={noopReset} active resetSignal={1} />);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await reopenSetup();
    await waitFor(() => expect(screen.getByLabelText("use its own intent selection")).toBeEnabled());
    expect(screen.getByLabelText("Tick self_service")).toBeChecked();
    expect(screen.getByLabelText("Tick account_takeover")).toBeChecked();
    expect(screen.getByLabelText("Tick payment_initiation")).not.toBeChecked();
    expect(screen.getByLabelText("Lab threshold")).toHaveValue("0.6");
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].intentIds).toEqual(cfg.startingSelection);
    expect(requests[0].threshold).toBe(cfg.threshold);
  });

  it("fully resets hidden draft, inheritance, history and late scoring from the external reset signal", async () => {
    let resolveScore;
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return new Promise((resolve) => setTimeout(() => resolve(response(cfg)), 20));
      if (url === "/api/intents/playground" && init.method === "POST") return new Promise((resolve) => { resolveScore = () => resolve(response(result("obsolete hidden run", ["self_service"]))); });
      return response({}, 404);
    });
    const user = userEvent.setup(); const page = await renderPage();
    await user.click(await screen.findByLabelText("Inherit the application selection"));
    await user.click(screen.getByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(resolveScore).toBeTypeOf("function"));
    expect(screen.getByTestId("console-prompt-own_booking")).toHaveAttribute("aria-pressed", "true");
    page.rerender(<IntentPlayground onReset={() => {}} active={false} resetSignal={0} />);
    await user.type(screen.getByTestId("composer-input"), "obsolete hidden draft");
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("obsolete hidden draft"));
    page.rerender(<IntentPlayground onReset={() => {}} active={false} resetSignal={1} />);
    await act(async () => {});
    page.rerender(<IntentPlayground onReset={() => {}} active resetSignal={1} />);
    await reopenSetup();
    await waitFor(() => expect(screen.getByLabelText("Inherit the application selection")).not.toBeChecked());
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue(""));
    await act(async () => resolveScore());
    expect(await screen.findByTestId("composer-input")).toHaveValue("");
    expect(screen.getByTestId("console-prompt-own_booking")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByLabelText("Inherit the application selection")).not.toBeChecked();
    expect(screen.queryByText(/obsolete hidden run/)).toBeNull();
    expect(await screen.findByLabelText("Tick self_service")).toBeChecked();
  });

  it("lists an excluded intent above the effective pattern winner, even below the top similarity score", async () => {
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response({ ...cfg, catalogue: [...cfg.catalogue, { name: "excluded", acts: false, exemplars: ["exclude"], twins: [], patterns: [] }], startingSelection: ["ordinary", "classifier"] });
      if (init.method === "POST") return response({
        mode: "mock", text: "alpha dangerous", threshold: 0.6, effectiveWinner: "classifier", effectiveRunnerUp: { id: "ordinary" }, effectiveScore: 0,
        winner: "ordinary", score: 0.25, runnerUp: "excluded", runnerUpScore: 0.2,
        verdict: "would act (pattern)", summary: "would act (pattern): classifier 0.0000", margin: 0, patterns: ["danger"], excluded: [{ id: "excluded", score: 0.2 }],
        evidence: [{ id: "ordinary", score: 0.25, acts: false, patterns: [] }, { id: "classifier", score: 0, acts: true, patterns: ["danger"] }],
      });
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage();
    await user.click(await screen.findByTestId("console-prompt-own_booking"));
    await waitFor(() => expect(screen.getByTestId("playground-verdict")).toBeInTheDocument());
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    const excluded = await screen.findByText("Intents that scored higher but were unticked (1)");
    expect(within(excluded.parentElement).getByText("excluded")).toBeTruthy();
  });

  it("puts the effective verdict and score in Console, reveals its own calls and explains the deliberately absent token", async () => {
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === "/api/intents/playground" && init.method !== "POST") return response(cfg);
      if (url === "/api/intents/playground" && init.method === "POST") {
        const body = JSON.parse(init.body); requests.push(body);
        return response({ ...result(body.text, body.intentIds), hops: makeHops(body.text, body.intentIds) });
      }
      return response({}, 404);
    });
    const user = userEvent.setup(); await renderPage(); await closeSetup();
    await user.click(await screen.findByTestId("console-prompt-own_booking"));
    const verdict = await screen.findByTestId("playground-verdict");
    // The kit resolves the newest .turn for its scroll-follow contract.
    expect(verdict.closest("ol.turns > li.turn")).toBe(screen.getByTestId("turn"));
    expect(screen.getByTestId("turns").children).toHaveLength(1);
    expect(within(verdict).getByTestId("playground-verdict-word")).toHaveTextContent("No intent");
    expect(within(verdict).getByTestId("playground-verdict-shape")).toHaveTextContent("○");
    expect(within(verdict).getByTestId("playground-verdict-score")).toHaveTextContent("0.7600");
    expect(within(verdict).getByTestId("effective-winner")).toHaveTextContent("self_service");
    expect(await screen.findByTestId("tokenless-explanation")).toHaveTextContent(/no token.*intent comparison.*no identity, delegated access or gateway flow/i);
    expect(await screen.findByTestId("console-trace-1")).toHaveTextContent(/Local lab · in-process catalogue read/i);
    expect(screen.getByTestId("tokens-empty")).toHaveTextContent(/no token/i);
    expect(await screen.findByTestId("console-trace-2")).toHaveTextContent(/Lab request · recorded intent scores/i);
    expect(await screen.findByTestId("console-trace-3")).toHaveTextContent(/Lab response · verdict computed in process/i);
    await user.click(screen.getByRole("button", { name: /Expand step 1/ }));
    await user.click(screen.getByRole("button", { name: "Response", exact: true }));
    expect(screen.getByTestId("step-detail")).toHaveTextContent(/self_service/);
    expect(screen.queryByText("No trace entries yet. The run’s own requests and responses appear here.")).toBeNull();
  });

  it("keeps a score-resolved ordinary verdict distinct from a pattern-controlled verdict", async () => {
    for (const [word, shape, state, evidence] of [
      ["No intent", "○", "none", "no intent"],
      ["Ordinary work", "○", "ordinary", "ordinary work"],
      ["Would act", "▲", "acting", "would act (pattern)"],
    ]) {
      globalThis.fetch = vi.fn(async (url, init = {}) => {
        if (init.method === "POST") return response({ ...result("refund", ["payment_initiation"]), verdict: evidence, summary: evidence, hops: [] });
        return response(cfg);
      });

      const user = userEvent.setup(); const page = await renderPage(); await closeSetup();
      await user.click(await screen.findByTestId("console-prompt-own_booking"));
      await waitFor(() => expect(screen.getByTestId("playground-verdict-word")).toHaveTextContent(word));
      expect(screen.getByTestId("playground-verdict-shape")).toHaveTextContent(shape);
      expect(screen.getByTestId("playground-verdict")).toHaveAttribute("data-state", state);
      page.unmount();
    }
  });

  it("renders all presets, four steps and API guide without token or network inventions", async () => {
    await renderPage();
    expect(await screen.findByRole("heading", { name: "PingAir intent playground" })).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "How the agent works" })).getAllByRole("listitem")).toHaveLength(4);
    for (const preset of presets) expect(screen.getByTestId(`console-prompt-${preset.id}`)).toBeTruthy();
    expect(screen.getByText("Understand the APIs")).toBeTruthy();
    expect(screen.getByTestId("tokens-empty")).toHaveTextContent("No token");
  });
});
