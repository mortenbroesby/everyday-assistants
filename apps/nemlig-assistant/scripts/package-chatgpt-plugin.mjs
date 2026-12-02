#!/usr/bin/env node
/* global Buffer, URL, console, process */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  linkSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  utimesSync,
  readFileSync,
  rmSync,
  renameSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = resolve(appRoot, "chatgpt-plugin-source");
const packageRoot = resolve(sourceRoot, "nemlig-shopping");
const pluginPath = resolve(packageRoot, "plugin.json");
const appPath = resolve(packageRoot, ".app.json");
const mcpPath = resolve(packageRoot, "mcp.json");
const cloudflareConfigPath = resolve(appRoot, "wrangler.jsonc");
const plugin = readJson(pluginPath);
const desktopPlugin = readJson(
  resolve(packageRoot, ".codex-plugin/plugin.json"),
);
const app = readJson(appPath);
const mcp = readJson(mcpPath);
const desktopMcp = readJson(resolve(packageRoot, ".mcp.json"));
const cloudflareConfig = readJson(cloudflareConfigPath);
const snapshot = readJson(join(packageRoot, "cloudflare/wrangler.jsonc"));
const archiveDirectory = resolve(appRoot, "chatgpt-plugin-archives");
const filename = `nemlig-shopping-${plugin.version}.zip`;
const candidatePath = join(archiveDirectory, filename);
const { mode, outputPath } = parseArgs(process.argv.slice(2));

validate();
const archiving = mode === "archive";
const checking = mode === "check";
const outputDirectory = dirname(outputPath);
if (!checking) {
  if (isInside(sourceRoot, outputPath)) {
    throw new Error("Choose an output path outside chatgpt-plugin-source.");
  }
  mkdirSync(outputDirectory, { recursive: true });
  const actualDirectory = realpathSync(outputDirectory);
  if (
    !archiving &&
    isInside(
      resolve(realpathSync(appRoot), "chatgpt-plugin-archives"),
      actualDirectory,
    )
  ) {
    throw new Error("Use --archive to create a new versioned ZIP.");
  }
  if (isInside(realpathSync(sourceRoot), actualDirectory)) {
    throw new Error("Choose an output path outside chatgpt-plugin-source.");
  }
}
const temporaryDirectory = mkdtempSync(
  join(checking ? tmpdir() : outputDirectory, ".nemlig-plugin-"),
);
try {
  const built = buildArchive(temporaryDirectory);
  if (checking) {
    if (!readFileSync(outputPath).equals(readFileSync(built))) {
      throw new Error(
        "Tracked candidate differs from the canonical package build.",
      );
    }
    console.log(`Verified ${outputPath}`);
  } else {
    if (archiving) {
      // Atomic create-only write, including concurrent packagers for the same version.
      linkSync(built, outputPath);
    } else {
      renameSync(built, outputPath);
    }
    console.log(`Created ${outputPath}`);
  }
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

function buildArchive(directory) {
  const names = [];
  for (const entry of readdirSync(packageRoot, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isDirectory()) {
      continue;
    }
    if (!entry.isFile()) {
      throw new Error("The plugin source must contain regular files.");
    }
    const source = join(entry.parentPath, entry.name);
    const member = relative(sourceRoot, source);
    const target = join(directory, member);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    // ZIP stores wall-clock time and Unix permissions. Normalize checkout metadata.
    chmodSync(target, 0o644);
    utimesSync(target, 946684800, 946684800);
    names.push(member);
  }
  const archive = join(directory, "package.zip");
  execFileSync("zip", ["-q", "-0", "-D", "-X", archive, ...names.sort()], {
    cwd: directory,
    env: { ...process.env, TZ: "UTC", ZIPOPT: "" },
  });
  execFileSync("unzip", ["-tq", archive]);
  return archive;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function parseArgs(args) {
  if (args.length === 0) {
    return {
      mode: "build",
      outputPath: resolve(appRoot, "dist/plugin", filename),
    };
  }
  if (args.length === 1 && ["--archive", "--check"].includes(args[0])) {
    return { mode: args[0].slice(2), outputPath: candidatePath };
  }
  if (args.length === 2 && args[0] === "--output") {
    return { mode: "build", outputPath: resolve(process.cwd(), args[1]) };
  }
  throw new Error(
    "Usage: node package-chatgpt-plugin.mjs [--archive | --check | --output <zip-path>]",
  );
}

function matchesHostedServer(config, hostedUrl) {
  const servers = config.mcpServers ?? {};
  const endpoint = servers.nemlig;
  return (
    Object.keys(servers).length === 1 &&
    endpoint?.type === "streamable-http" &&
    endpoint.url === hostedUrl &&
    Object.keys(endpoint.headers ?? {}).length === 0
  );
}

function validateHostedBinding(config) {
  const production = config.env?.production;
  const productionVars = production?.vars;
  const hostedUrl = productionVars?.NEMLIG_MCP_PUBLIC_URL;
  const hostedOrigin =
    typeof hostedUrl === "string" ? new URL(hostedUrl) : null;
  const hasCustomDomain = production?.routes?.some(
    (route) =>
      route.custom_domain === true && route.pattern === hostedOrigin?.hostname,
  );
  if (
    !matchesHostedServer(mcp, hostedUrl) ||
    hostedOrigin?.protocol !== "https:" ||
    productionVars?.NEMLIG_MCP_AUTH0_AUDIENCE !== hostedUrl ||
    !productionVars?.NEMLIG_MCP_AUTH0_ISSUER?.startsWith("https://") ||
    !hasCustomDomain
  ) {
    throw new Error(
      "mcp.json must match the production HTTPS MCP URL and OAuth resource settings.",
    );
  }

  if (
    desktopPlugin.mcpServers !== "./.mcp.json" ||
    !matchesHostedServer(desktopMcp, hostedUrl)
  ) {
    throw new Error(
      "The desktop plugin must bind only the configured Nemlig MCP endpoint.",
    );
  }
}

function validate() {
  if (
    plugin.name !== "nemlig-shopping" ||
    !/^\d+\.\d+\.\d+$/.test(plugin.version)
  ) {
    throw new Error(
      "plugin.json must define the package name and a semantic version.",
    );
  }

  if (plugin.author?.email) {
    throw new Error(
      "Do not package the private export's author email in this public repository.",
    );
  }

  if (
    desktopPlugin.name !== plugin.name ||
    desktopPlugin.version !== plugin.version ||
    desktopPlugin.description !== plugin.description ||
    desktopPlugin.apps !== plugin.extensions?.["com.openai"]?.apps ||
    JSON.stringify(desktopPlugin.author) !== JSON.stringify(plugin.author) ||
    JSON.stringify(desktopPlugin.keywords) !==
      JSON.stringify(plugin.keywords) ||
    JSON.stringify(desktopPlugin.interface) !==
      JSON.stringify(plugin.extensions?.["com.openai"]?.interface)
  ) {
    throw new Error("The desktop plugin manifest must mirror plugin.json.");
  }

  const shortDescription =
    plugin.extensions?.["com.openai"]?.interface?.shortDescription;
  if (
    !Array.isArray(plugin.keywords) ||
    plugin.keywords.length === 0 ||
    typeof shortDescription !== "string" ||
    shortDescription.length > 30
  ) {
    throw new Error(
      "Add plugin keywords and keep shortDescription at or below 30 characters.",
    );
  }

  const openAi = plugin.extensions?.["com.openai"];
  if (
    openAi?.apps !== "./.app.json" ||
    app.apps?.["nemlig-assistant"]?.id !==
      "asdk_app_6ac7995a68648191bafab7459ab55953" ||
    app.apps["nemlig-assistant"].required !== true
  ) {
    throw new Error("The package must bind to the registered Nemlig MCP app.");
  }

  validateHostedBinding(cloudflareConfig);
  validateHostedBinding(snapshot);
  if (
    cloudflareConfig.env.production.vars.NEMLIG_MCP_AUTH0_ISSUER !==
    snapshot.env.production.vars.NEMLIG_MCP_AUTH0_ISSUER
  ) {
    throw new Error(
      "The packaged OAuth issuer must match the service configuration.",
    );
  }

  const icon = openAi.interface?.logo;
  if (
    !icon ||
    openAi.interface?.composerIcon !== icon ||
    !icon.startsWith("./")
  ) {
    throw new Error(
      "The logo and composer icon must use the same package-local image.",
    );
  }

  const iconBytes = readFileSync(resolve(packageRoot, icon.slice(2)));
  const connectorIconBytes = readFileSync(
    resolve(packageRoot, "assets/connector-icon.png"),
  );
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (
    !iconBytes.subarray(0, pngSignature.length).equals(pngSignature) ||
    iconBytes.readUInt32BE(16) !== 1024 ||
    iconBytes.readUInt32BE(20) !== 1024
  ) {
    throw new Error("The configured icon must be a valid 1024 x 1024 PNG.");
  }
  if (
    !connectorIconBytes.subarray(0, pngSignature.length).equals(pngSignature) ||
    connectorIconBytes.readUInt32BE(16) !== 256 ||
    connectorIconBytes.readUInt32BE(20) !== 256 ||
    connectorIconBytes.length > 10_000
  ) {
    throw new Error(
      "The ChatGPT MCP connector icon must be a 256 x 256 PNG below 10 KB.",
    );
  }

  // Pin the reviewed plugin artwork independently of the separate MCP handshake icon.
  const expectedIconSha256 =
    "4f7d00a3df3b5729e5d008e05191a00effd755587e3ea631bb3f36adb6e78315";
  if (
    createHash("sha256").update(iconBytes).digest("hex") !== expectedIconSha256
  ) {
    throw new Error("The plugin icon must match the pinned plugin artwork.");
  }

  const skillsDirectory = resolve(packageRoot, "skills");
  if (
    !readFileSync(resolve(skillsDirectory, "grocery-shopping/SKILL.md"), "utf8")
  ) {
    throw new Error("The grocery shopping skill is missing or empty.");
  }

  if (!readFileSync(resolve(packageRoot, "README.md"), "utf8")) {
    throw new Error("The packaged README is missing or empty.");
  }
}

function isInside(parent, target) {
  return target === parent || target.startsWith(`${parent}${sep}`);
}
