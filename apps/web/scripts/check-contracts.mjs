import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const repoRoot = resolve(webDir, "../..");
const contract = resolve(repoRoot, "packages/contracts/openapi.yaml");
const checkedIn = resolve(repoRoot, "packages/contracts/src/generated.ts");
const temporaryDirectory = mkdtempSync(join(tmpdir(), "atlas-contract-"));
const generated = join(temporaryDirectory, "generated.ts");
const cli = resolve(webDir, "node_modules/.bin/openapi-typescript");

try {
  execFileSync(process.execPath, [cli, contract, "-o", generated], { cwd: webDir, stdio: "inherit" });
  if (readFileSync(generated, "utf8") !== readFileSync(checkedIn, "utf8")) {
    process.stderr.write("Generated API types differ. Run bun run contracts:generate and review the diff.\n");
    process.exitCode = 1;
  } else {
    process.stdout.write("Generated API types match the OpenAPI contract.\n");
  }
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
