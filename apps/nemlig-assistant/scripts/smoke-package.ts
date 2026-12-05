import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  PRODUCT_VIEWER_RESOURCE_URI,
  readProductViewerArtifact,
} from "../src/product-viewer.js";
import { readLocalViewerGeneration } from "./viewer-generation.js";

const execute = promisify(execFile);
const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const tempRoot = await mkdtemp(
  path.join(tmpdir(), "nemlig-assistant-package-"),
);
const sourceManifest = JSON.parse(
  await readFile(path.join(packageRoot, "package.json"), "utf8"),
) as { version?: string };

try {
  const { stdout } = await execute(
    "npm",
    ["pack", "--json", "--pack-destination", tempRoot],
    { cwd: packageRoot },
  );
  const jsonStart = stdout.lastIndexOf("[\n  {");
  assert.notEqual(jsonStart, -1, "npm pack returned no JSON result");
  const [packed] = JSON.parse(stdout.slice(jsonStart)) as [
    {
      filename: string;
      files: Array<{ path: string }>;
    },
  ];
  assert.ok(packed, "npm pack returned no package");
  const packedPaths = packed.files.map((file) => file.path).sort();
  assert.deepEqual(
    packedPaths.filter((path) => !path.startsWith("dist/ui-static/")),
    [
      "FRONTEND-LAB-LICENSE.md",
      "README.md",
      "dist/cli.js",
      "dist/cli.js.map",
      "dist/http.js",
      "dist/http.js.map",
      "dist/mcp.js",
      "dist/mcp.js.map",
      "package.json",
    ],
  );
  const packedViewerAssets = packedPaths.filter((path) =>
    path.startsWith("dist/ui-static/ui/nemlig/"),
  );
  assert.equal(packedViewerAssets.length, 4);
  assert.ok(
    packedViewerAssets.includes("dist/ui-static/ui/nemlig/photos/2301197.webp"),
  );
  assert.ok(
    packedViewerAssets.includes("dist/ui-static/ui/nemlig/manifest.json"),
  );
  assert.equal(
    packedViewerAssets.filter((path) =>
      /\/assets\/[a-f0-9]{64}\.(?:js|css)$/u.test(path),
    ).length,
    2,
  );
  assert.doesNotMatch(
    packedPaths.join("\n"),
    /test|credential|token|cookie|\.auth|python/i,
  );

  await writeFile(
    path.join(tempRoot, "package.json"),
    `${JSON.stringify({ private: true }, null, 2)}\n`,
  );
  await execute(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      path.join(tempRoot, packed.filename),
    ],
    { cwd: tempRoot },
  );

  const manifest = JSON.parse(
    await readFile(
      path.join(tempRoot, "node_modules", "nemlig-assistant", "package.json"),
      "utf8",
    ),
  ) as {
    name?: string;
    version?: string;
    bin?: Record<string, string>;
    dependencies?: Record<string, string>;
  };
  assert.equal(manifest.name, "nemlig-assistant");
  assert.equal(manifest.version, sourceManifest.version);
  assert.deepEqual(Object.keys(manifest.bin ?? {}).sort(), [
    "nemlig",
    "nemlig-assistant",
    "nemlig-mcp",
    "nemlig-mcp-http",
  ]);
  for (const browserBuildInput of [
    "@emotion/react",
    "@emotion/styled",
    "@modelcontextprotocol/ext-apps",
    "react",
    "react-dom",
  ]) {
    assert.equal(manifest.dependencies?.[browserBuildInput], undefined);
  }

  const installed = path.join(
    tempRoot,
    "node_modules",
    "nemlig-assistant",
    "dist",
  );
  const installedStatic = path.join(
    tempRoot,
    "node_modules",
    "nemlig-assistant",
    "dist",
    "ui-static",
  );
  const viewerGeneration = await readLocalViewerGeneration(installedStatic);
  assert.equal(viewerGeneration.assets.size, 2);
  const imports = await execute(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `globalThis.fetch=()=>{throw new Error("fetch during import")};await Promise.all(${JSON.stringify(["cli.js", "mcp.js", "http.js"].map((file) => pathToFileURL(path.join(installed, file)).href))}.map((entry) => import(entry)))`,
    ],
    { env: { PATH: process.env.PATH ?? "" }, timeout: 30_000 },
  );
  assert.equal(imports.stdout, "");
  assert.equal(imports.stderr, "");

  const bin = (name: string): string =>
    path.join(tempRoot, "node_modules", ".bin", name);
  const help = await execute(bin("nemlig"), ["--help"], {
    env: { PATH: process.env.PATH ?? "" },
  });
  for (const command of [
    "login",
    "search",
    "favorites",
    "departments",
    "browse",
    "cart",
    "add",
    "remove",
    "clear-basket",
  ]) {
    assert.match(help.stdout, new RegExp(`^\\s{2}${command}(?:\\s|$)`, "mu"));
  }
  assert.doesNotMatch(
    help.stdout,
    /plan_my_shopping|\bplan\b|feature-request|parse|checkout|--password/iu,
  );

  const transport = new StdioClientTransport({
    command: bin("nemlig-mcp"),
    env: { ...process.env },
  });
  const client = new Client(
    { name: "package-smoke", version: "1.0.0" },
    {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
    },
  );
  await client.connect(transport);
  try {
    assert.equal(client.getServerVersion()?.name, "nemlig-assistant");
    assert.equal(client.getServerVersion()?.version, sourceManifest.version);
    assert.doesNotMatch(client.getInstructions() ?? "", /^Current release:/u);
    const tools = (await client.listTools()).tools
      .filter(
        (tool) =>
          !tool._meta?.ui ||
          (
            (tool._meta.ui as { visibility?: string[] }).visibility ?? []
          ).includes("model"),
      )
      .map((tool) => tool.name)
      .sort();
    assert.deepEqual(tools, [
      "check_nemlig_connection",
      "confirm_basket_deletion",
      "find_groceries",
      "get_nemlig_diagnostics",
      "get_profile",
      "review_basket_deletion",
      "show_my_basket",
      "show_product_review",
      "start_product_review",
      "submit_product_review_conversation",
      "update_product_review_conversation",
    ]);
    assert.doesNotMatch(
      tools.join("\n"),
      /add_to_cart|remove_from_cart|replace_cart_line|clear_cart/,
    );
    assert.doesNotMatch(tools.join("\n"), /recipe|checkout|order|payment/i);
    const viewer = await client.readResource({
      uri: PRODUCT_VIEWER_RESOURCE_URI,
    });
    assert.equal(viewer.contents.length, 1);
    const resource = viewer.contents[0];
    assert.ok(resource && "text" in resource);
    assert.equal(resource.mimeType, "text/html;profile=mcp-app");
    assert.equal(PRODUCT_VIEWER_RESOURCE_URI, "ui://nemlig/shell-v2.html");
    assert.match(resource.text, /\/ui\/nemlig\/manifest\.json/u);
    assert.match(resource.text, /Nothing has been changed/u);
    assert.equal(resource.text, readProductViewerArtifact().html);
  } finally {
    await client.close();
  }

  console.log("Packed Nemlig Assistant interfaces verified.");
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
