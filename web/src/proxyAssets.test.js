import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { productionBrandAsset } from "./proxyAssets";

const cases = [
  ["AgentColumn.jsx", 'className="avatar__mark" src="branding/ping-logo.png"', 'className="avatar__mark" src="/branding/ping-logo.png"'],
  ["PingSpinner.jsx", 'src = "branding/ping-logo.png"', 'src = "/branding/ping-logo.png"'],
  ["ConsoleViews.jsx", 'logo: { src: "./branding/ping-identity.svg"', 'logo: { src: "/branding/ping-identity.svg"'],
];

for (const [name, original, replacement] of cases) {
  const id = join(dirname(fileURLToPath(import.meta.url)), "agent-run", name);
  const source = readFileSync(id, "utf8");
  it(`rewrites only the pinned ${name} brand URL in the production bundle`, () => {
    const output = productionBrandAsset(source, id);
    expect(output.code).toContain(replacement);
    expect(output.code.replace(replacement, original)).toBe(source);
    expect(() => productionBrandAsset(source.replace(original, original.replace(/branding\/[^\"]+/, "elsewhere.png")), id)).toThrow("byte-pinned");
    expect(() => productionBrandAsset(source.replace("export", "changed"), id)).toThrow("byte-pinned");
  });
}

it("does not affect modules outside the exact pinned trio", () => {
  expect(productionBrandAsset("", join(dirname(fileURLToPath(import.meta.url)), "components/IntentPlayground.jsx"))).toBeNull();
});
