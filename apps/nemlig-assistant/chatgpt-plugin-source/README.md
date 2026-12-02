# Nemlig Assistant plugin source

The `nemlig-shopping/` directory is the source for the private ChatGPT plugin.
It contains the package manifest, the registered ChatGPT MCP app binding, the
portable remote MCP endpoint, the shopping skill, and the repository icon. It
does not contain credentials or deploy the Cloudflare Worker.

From the repository root, build the ZIP with:

```sh
node apps/nemlig-assistant/scripts/package-chatgpt-plugin.mjs
```

The default output is `apps/nemlig-assistant/dist/plugin/nemlig-shopping-0.1.9.zip`.
To verify the tracked candidate against the complete source package, including its packaging-time Worker configuration, run the read-only check:

```sh
node apps/nemlig-assistant/scripts/package-chatgpt-plugin.mjs --check
```

For a new candidate, increment the version in both manifests and copy the app’s current `wrangler.jsonc` into `nemlig-shopping/cloudflare/wrangler.jsonc`. Review the packaged restore reference and other changes, then run the same script with `--archive`. This creates a versioned ZIP in `chatgpt-plugin-archives/` and fails if that filename already exists. The normal package test checks the tracked candidate. The builder fixes member order, timestamps, file modes and storage method so independent checkouts can compare the entire ZIP byte for byte.

The packager checks the MCP endpoint and OAuth settings against both the packaged snapshot and the app’s current `wrangler.jsonc`. Other Worker configuration changes can ship independently. The packager also checks the local skill, icons and ZIP integrity.
`assets/icon.png` is the package logo;
`assets/connector-icon.png` is a 256 x 256 copy of that repository icon sized
for ChatGPT's 10 KB custom MCP form. The server's OAuth discovery and actual
tool/UI behavior still need live connection checks. Keep the plugin private
and unshared.

OpenAI's [connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt)
and [package guide](https://developers.openai.com/plugins/build/plugins) define
the setup:

1. In ChatGPT Plugins, add a custom MCP server with the production `/mcp` URL
   from `wrangler.jsonc`. Use OAuth with the discovered Auth0 endpoints,
   Client Identifier Metadata Document registration, and the advertised
   `use:nemlig-assistant` scope. Use `assets/connector-icon.png` for the icon.
2. Copy the new `plugin_asdk_app_…` ID from its ChatGPT URL. In `.app.json`,
   bind the corresponding `asdk_app_…` ID; update the packager's binding check.
3. Increase `plugin.json`'s version, build the ZIP, and create or update the
   private package plugin through Plugin Creator. Connect the account, then
   test a read-only tool in a new ChatGPT Work conversation.

The separate ChatGPT app registration holds OAuth settings and the connected
account. The ZIP cannot recreate that hosted registration by itself. It binds
the registered app to the shopping skill and portable MCP settings. ChatGPT
Work web currently exposes the registered app; the package page offers an
"Open in desktop app" link. Updating the ZIP does not update the remote
server; deploy that separately through the repository's existing workflow.

## Active package

Use `nemlig-shopping` with app `asdk_app_6ac7995a68648191bafab7459ab55953`.
The older `nemlig-assistant` package points at a retired app and should not be
installed alongside it. Keep the connected MCP app: the package supplies a
skill and default prompt; it does not replace that connection.

Candidate 0.1.9 aligns the package with search → temporary draft → separately
authorized basket addition → optional whole-basket list save. A saved Nemlig
list can be loaded as a read-only draft source. Plain search remains read-only;
draft edits are local; unprotected drafts expire after two hours of inactivity,
while unresolved work remains available until resolved. All process-local
drafts disappear after a server restart. Its
desktop compatibility manifest mirrors the root manifest. Build from this
source and use a guarded Plugin Creator update of the existing private package;
a repository merge alone does not update installed package instructions. After
the owner updates the private package, refresh tools and check read-only flows
in a fresh ChatGPT session before any separately authorized basket test.
