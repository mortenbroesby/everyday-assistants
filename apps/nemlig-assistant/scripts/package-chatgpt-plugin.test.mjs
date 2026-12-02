import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourcePackage = resolve(appRoot, "chatgpt-plugin-source");
const sourcePackager = resolve(appRoot, "scripts/package-chatgpt-plugin.mjs");

const createFixture = () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "nemlig-plugin-package-test-"));
  const fixtureAppRoot = join(tempRoot, "app");
  mkdirSync(join(fixtureAppRoot, "scripts"), { recursive: true });
  cpSync(sourcePackage, join(fixtureAppRoot, "chatgpt-plugin-source"), {
    recursive: true,
  });
  cpSync(
    resolve(appRoot, "wrangler.jsonc"),
    join(fixtureAppRoot, "wrangler.jsonc"),
  );
  cpSync(
    sourcePackager,
    join(fixtureAppRoot, "scripts/package-chatgpt-plugin.mjs"),
  );
  return {
    tempRoot,
    fixtureAppRoot,
    cleanup: () => rmSync(tempRoot, { recursive: true, force: true }),
  };
};

const runPackager = (fixture, outputPath, args = ["--output", outputPath]) =>
  spawnSync(
    process.execPath,
    [
      join(fixture.fixtureAppRoot, "scripts/package-chatgpt-plugin.mjs"),
      ...args,
    ],
    {
      cwd: fixture.tempRoot,
      encoding: "utf8",
      timeout: 15_000,
      maxBuffer: 256_000,
    },
  );

const readArchiveText = (archive, entry) =>
  execFileSync("unzip", ["-p", archive, `nemlig-shopping/${entry}`], {
    encoding: "utf8",
  });

const assertCurrentShoppingGuidance = (manifest, skill) => {
  const guidance = [
    manifest.description,
    manifest.extensions["com.openai"].interface.defaultPrompt,
    manifest.extensions["com.openai"].interface.longDescription,
    skill,
  ].join("\n");
  assert.match(guidance, /temporary (?:basket )?draft/iu);
  assert.match(skill, /start_product_review.*items/iu);
  assert.match(skill, /draft_id.*review_context_id/iu);
  assert.match(skill, /submission_id/iu);
  assert.match(skill, /app-only.*save_basket_as_shopping_list/iu);
  assert.doesNotMatch(
    guidance,
    /automatically saved shopping list|generate one creation_id|edits persist directly to (?:the|a) (?:selected )?list/iu,
  );
};

test("packages the configured plugin with the pinned plugin artwork", () => {
  const fixture = createFixture();
  try {
    const outputPath = join(fixture.tempRoot, "plugin.zip");
    const result = runPackager(fixture, outputPath);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(outputPath));
    const archivedIcon = execFileSync("unzip", [
      "-p",
      outputPath,
      "nemlig-shopping/assets/icon.png",
    ]);
    const sourceIcon = readFileSync(
      join(
        fixture.fixtureAppRoot,
        "chatgpt-plugin-source/nemlig-shopping/assets/icon.png",
      ),
    );
    assert.deepEqual(archivedIcon, sourceIcon);
    const manifest = JSON.parse(readArchiveText(outputPath, "plugin.json"));
    const desktopManifest = JSON.parse(
      readArchiveText(outputPath, ".codex-plugin/plugin.json"),
    );
    const skill = readArchiveText(
      outputPath,
      "skills/grocery-shopping/SKILL.md",
    );
    assert.equal(manifest.version, "0.1.9");
    assert.equal(desktopManifest.version, manifest.version);
    assert.equal(desktopManifest.description, manifest.description);
    assert.deepEqual(
      desktopManifest.interface,
      manifest.extensions["com.openai"].interface,
    );
    assert.deepEqual(
      manifest,
      JSON.parse(
        readFileSync(
          join(
            fixture.fixtureAppRoot,
            "chatgpt-plugin-source/nemlig-shopping/plugin.json",
          ),
          "utf8",
        ),
      ),
    );
    assert.equal(
      skill,
      readFileSync(
        join(
          fixture.fixtureAppRoot,
          "chatgpt-plugin-source/nemlig-shopping/skills/grocery-shopping/SKILL.md",
        ),
        "utf8",
      ),
    );
    assertCurrentShoppingGuidance(manifest, skill);
    assert.match(readArchiveText(outputPath, "README.md"), /temporary/u);
    assert.match(
      readArchiveText(outputPath, "mcp.json"),
      /https:\/\/nemlig-mcp\.broesby\.dk\/mcp/u,
    );
    assert.match(
      readArchiveText(outputPath, ".app.json"),
      /asdk_app_6ac7995a68648191bafab7459ab55953/u,
    );
  } finally {
    fixture.cleanup();
  }
});

test("packaged guidance check catches superseded native-list instructions", () => {
  const manifest = JSON.parse(
    readFileSync(join(sourcePackage, "nemlig-shopping/plugin.json"), "utf8"),
  );
  const skill = readFileSync(
    join(sourcePackage, "nemlig-shopping/skills/grocery-shopping/SKILL.md"),
    "utf8",
  );
  assertCurrentShoppingGuidance(manifest, skill);
  assert.throws(() =>
    assertCurrentShoppingGuidance(
      manifest,
      `${skill}\nGenerate one creation_id for an automatically saved shopping list.`,
    ),
  );
});

test("rejects a stale desktop plugin manifest", () => {
  const fixture = createFixture();
  try {
    const outputPath = join(fixture.tempRoot, "plugin.zip");
    const desktopManifestPath = join(
      fixture.fixtureAppRoot,
      "chatgpt-plugin-source/nemlig-shopping/.codex-plugin/plugin.json",
    );
    const desktopManifest = JSON.parse(
      readFileSync(desktopManifestPath, "utf8"),
    );
    desktopManifest.version = "0.1.6";
    writeFileSync(desktopManifestPath, JSON.stringify(desktopManifest));
    const result = runPackager(fixture, outputPath);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /desktop plugin manifest must mirror/u);
    assert.equal(existsSync(outputPath), false);
  } finally {
    fixture.cleanup();
  }
});

test("rejects a plugin icon that differs from the pinned plugin artwork", () => {
  const fixture = createFixture();
  try {
    appendFileSync(
      join(
        fixture.fixtureAppRoot,
        "chatgpt-plugin-source/nemlig-shopping/assets/icon.png",
      ),
      Buffer.from([0]),
    );
    const outputPath = join(fixture.tempRoot, "plugin.zip");
    const result = runPackager(fixture, outputPath);
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /The plugin icon must match the pinned plugin artwork/u,
    );
    assert.equal(existsSync(outputPath), false);
  } finally {
    fixture.cleanup();
  }
});

test("candidate bytes survive independent rebuilds and every issued ZIP is preserved", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const archives = join(fixture.fixtureAppRoot, "chatgpt-plugin-archives");
  mkdirSync(archives);
  const issued = join(archives, "nemlig-shopping-0.1.8.zip");
  writeFileSync(issued, "prior release");
  assert.notEqual(runPackager(fixture, issued).status, 0);
  assert.equal(readFileSync(issued, "utf8"), "prior release");
  const create = runPackager(fixture, null, ["--archive"]);
  assert.equal(create.status, 0, create.stderr);
  const check = () => runPackager(fixture, null, ["--check"]);
  const skill = join(
    fixture.fixtureAppRoot,
    "chatgpt-plugin-source/nemlig-shopping/skills/grocery-shopping/SKILL.md",
  );
  utimesSync(skill, 1000000000, 1000000000);
  assert.equal(check().status, 0);
  const candidate = join(archives, "nemlig-shopping-0.1.9.zip");
  const original = readFileSync(candidate);
  assert.notEqual(runPackager(fixture, null, ["--archive"]).status, 0);
  assert.deepEqual(readFileSync(candidate), original);
  appendFileSync(skill, "\nChanged guidance.\n");
  assert.notEqual(check().status, 0);
  assert.deepEqual(readFileSync(candidate), original);
});

test("current tracked candidate matches the source and build inputs", () => {
  const check = spawnSync(process.execPath, [sourcePackager, "--check"], {
    encoding: "utf8",
  });
  assert.equal(check.status, 0, check.stderr);
  const source = join(sourcePackage, "nemlig-shopping");
  const { version } = JSON.parse(
    readFileSync(join(source, "plugin.json"), "utf8"),
  );
  const archived = join(
    appRoot,
    "chatgpt-plugin-archives",
    `nemlig-shopping-${version}.zip`,
  );
  const members = execFileSync("unzip", ["-Z1", archived], { encoding: "utf8" })
    .trimEnd()
    .split("\n");
  const expected = new Map();
  for (const entry of readdirSync(source, {
    recursive: true,
    withFileTypes: true,
  }).filter((entry) => entry.isFile())) {
    const file = join(entry.parentPath, entry.name);
    expected.set(relative(sourcePackage, file), file);
  }
  assert.deepEqual(members.sort(), [...expected.keys()].sort());
  for (const [member, file] of expected) {
    assert.deepEqual(
      execFileSync("unzip", ["-p", archived, member]),
      readFileSync(file),
      member,
    );
  }
});

test("detects altered, missing and additional archive entries", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const result = runPackager(fixture, null, ["--archive"]);
  assert.equal(result.status, 0, result.stderr);
  const candidate = join(
    fixture.fixtureAppRoot,
    "chatgpt-plugin-archives/nemlig-shopping-0.1.9.zip",
  );
  const good = readFileSync(candidate);
  writeFileSync(join(fixture.tempRoot, "extra"), "unexpected");
  for (const args of [
    ["-d", candidate, "nemlig-shopping/README.md"],
    [candidate, "extra"],
  ]) {
    execFileSync("zip", ["-q", ...args], { cwd: fixture.tempRoot });
    assert.notEqual(runPackager(fixture, null, ["--check"]).status, 0);
    writeFileSync(candidate, good);
  }
  writeFileSync(candidate, "damaged");
  assert.notEqual(runPackager(fixture, null, ["--check"]).status, 0);
});

test("refuses a desktop endpoint different from the portable MCP binding", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const path = join(
    fixture.fixtureAppRoot,
    "chatgpt-plugin-source/nemlig-shopping/.mcp.json",
  );
  const desktop = JSON.parse(readFileSync(path, "utf8"));
  desktop.mcpServers.nemlig.url = "https://example.invalid/";
  writeFileSync(path, JSON.stringify(desktop));
  assert.notEqual(
    runPackager(fixture, join(fixture.tempRoot, "plugin.zip")).status,
    0,
  );
});

test("an unrelated Worker configuration change preserves plugin parity, while an endpoint change fails validation", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const created = runPackager(fixture, null, ["--archive"]);
  assert.equal(created.status, 0, created.stderr);
  const configPath = join(fixture.fixtureAppRoot, "wrangler.jsonc");
  const liveConfig = JSON.parse(readFileSync(configPath, "utf8"));
  liveConfig.name += "-changed";
  writeFileSync(configPath, JSON.stringify(liveConfig));
  const checked = runPackager(fixture, null, ["--check"]);
  assert.equal(checked.status, 0, checked.stderr);
  liveConfig.env.production.vars.NEMLIG_MCP_PUBLIC_URL =
    "https://example.invalid/mcp";
  writeFileSync(configPath, JSON.stringify(liveConfig));
  assert.notEqual(runPackager(fixture, null, ["--check"]).status, 0);
});

test("the packaged Worker snapshot must also name the plugin endpoint", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const path = join(
    fixture.fixtureAppRoot,
    "chatgpt-plugin-source/nemlig-shopping/cloudflare/wrangler.jsonc",
  );
  const config = JSON.parse(readFileSync(path, "utf8"));
  config.env.production.vars.NEMLIG_MCP_PUBLIC_URL =
    "https://example.invalid/mcp";
  writeFileSync(path, JSON.stringify(config));
  const result = runPackager(fixture, join(fixture.tempRoot, "plugin.zip"));
  assert.notEqual(result.status, 0);
});
