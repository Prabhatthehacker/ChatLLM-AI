import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workspace = path.join(root, "vendor", "codex-main", "codex-rs");
const cargo = process.platform === "win32" ? "cargo.exe" : "cargo";

const result = spawnSync(cargo, [
  "build", "--release", "--manifest-path", path.join(workspace, "Cargo.toml"),
  "--package", "codex-cli", "--bin", "codex",
], { cwd: root, stdio: "inherit", shell: false });

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const executableName = process.platform === "win32" ? "codex.exe" : "codex";
const built = path.join(workspace, "target", "release", executableName);
const destinationDirectory = path.join(root, "build-resources", "codex");
const destination = path.join(destinationDirectory, executableName);
mkdirSync(destinationDirectory, { recursive: true });
copyFileSync(built, destination);
if (process.platform !== "win32") chmodSync(destination, 0o755);
console.log(`Staged Codex CLI runtime: ${path.relative(root, destination)}`);
