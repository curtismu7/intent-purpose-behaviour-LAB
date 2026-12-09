// The lab proxy strips its pathname prefix before forwarding /branding/*, then routes
// using the cookie set when the prefixed page was opened. Use root-relative public
// asset paths in production only; copied shared sources and their pins stay untouched.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = dirname(fileURLToPath(import.meta.url));
const MARKS = {
  "agent-run/AgentColumn.jsx": 'className="avatar__mark" src="branding/ping-logo.png"',
  "agent-run/PingSpinner.jsx": 'src = "branding/ping-logo.png"',
  "agent-run/ConsoleViews.jsx": 'logo: { src: "./branding/ping-identity.svg"',
};

export function productionBrandAsset(code, id) {
  const relative = Object.keys(MARKS).find((name) => id.endsWith(`/src/${name}`));
  if (!relative) return null;
  const manifest = readFileSync(join(ROOT, "agent-run/agent-run.sha256"), "utf8");
  const digest = manifest.match(new RegExp(`^([0-9a-f]{64})  ${relative.split("/").pop()}$`, "m"))?.[1];
  if (!digest || createHash("sha256").update(code).digest("hex") !== digest) throw new Error(`${relative} must remain byte-pinned`);
  const mark = MARKS[relative];
  if (code.split(mark).length !== 2) throw new Error(`${relative}: expected exactly one Ping brand path`);
  return { code: code.replace(mark, mark.replace(/(\.\/)?branding\//, "/branding/")), map: null };
}

export const proxyBrandAssets = {
  name: "ipb-proxy-brand-assets",
  // Before JSX compilation: the hash and exact snippets describe the copied source.
  enforce: "pre",
  transform(code, id) { return productionBrandAsset(code, id.split("?", 1)[0]); },
};
