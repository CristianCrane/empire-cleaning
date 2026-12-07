import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, type Rolldown } from "vite";
import { afterEach, expect, onTestFailed, test, vi } from "vitest";
import { APPLICATION_KEY } from "./application-key.ts";
import { monitoringBuild } from "./vite.ts";

const cwd = process.cwd();
let root: string | undefined;
let sentry: Server | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.chdir(cwd);
  sentry?.close();
  sentry = undefined;
  if (root) await rm(root, { recursive: true, force: true });
});

// web's build as Render runs it, in the site's own folder, where the plugin
// looks for the maps to delete (vite.ts)
const buildSite = async () => {
  root = await mkdtemp(join(tmpdir(), "monitoring-build-"));
  process.chdir(root);
  await writeFile(join(root, "main.js"), "console.log('hi');\n");
  const [result] = (await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: monitoringBuild("web"),
    build: {
      outDir: "dist",
      lib: { entry: join(root, "main.js"), formats: ["es"], fileName: "main" },
    },
  })) as Rolldown.RolldownOutput[];
  const [chunk] = result!.output;
  return {
    chunk,
    code: await readFile(join(root, "dist", chunk.fileName), "utf8"),
    dist: await readdir(join(root, "dist")),
  };
};

// The browser counts an uncaught error with no frame from our builds as
// someone else's and drops it (./index.ts), so a build without the mark would
// drop every one. Builds without SENTRY_AUTH_TOKEN (CI, a test site without
// one) must mark their code too (#458)
test("a build without a token marks its code as ours and makes no map", async () => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", "");

  const { code, dist } = await buildSite();

  expect(code).toContain(`_sentryBundlerPluginAppKey:${APPLICATION_KEY}`);
  expect(dist).not.toContainEqual(expect.stringMatching(/\.map$/));
});

// With the token (Render's builds), the maps are made, sent to Sentry and
// deleted, so the public site never serves our source. Sentry here is a local
// server that turns every request down, so nothing leaves the machine: the
// plugin logs the failed upload and deletes the maps all the same, as after a
// real one. A Sentry, glob or minimatch bump that broke the delete fails here
// rather than on the live site (#366, #605)
test("a build with a token marks its code and deletes the maps it made", async () => {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url ?? "");
    response.writeHead(400).end("{}");
  });
  sentry = server;
  await new Promise<void>((listening) =>
    server.listen(0, "127.0.0.1", listening),
  );
  const { port } = server.address() as AddressInfo;
  vi.stubEnv("SENTRY_AUTH_TOKEN", "test-token");
  vi.stubEnv("SENTRY_ORG", "test-org");
  vi.stubEnv("SENTRY_URL", `http://127.0.0.1:${port}/`);
  // the plugin prints each refused request with its stack: kept out of a
  // passing run's log, where it would read as a failure, and printed when
  // the test fails, as it's then the line that says why
  const print = console.error.bind(console);
  const printed = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFailed(() => printed.mock.calls.forEach((call) => print(...call)));

  const { chunk, code, dist } = await buildSite();

  expect(code).toContain(`_sentryBundlerPluginAppKey:${APPLICATION_KEY}`);
  // the map was made and the upload tried, so the delete had work to do
  expect(chunk.sourcemapFileName).toBe(`${chunk.fileName}.map`);
  expect(asked).toContainEqual(expect.stringContaining("/chunk-upload/"));
  expect(dist).toEqual([chunk.fileName]);
  expect(code).not.toContain("sourceMappingURL");
});
