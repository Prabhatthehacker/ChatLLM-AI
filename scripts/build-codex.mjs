import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workspace = path.join(root, "vendor", "codex-main", "codex-rs");
if (process.platform !== "win32") throw new Error("The packaged target is Windows x64. Build Codex on Windows with the stable Rust toolchain.");
const cargo = "cargo.exe";
const targets = [
  ["codex-cli", "codex"],
  ["codex-windows-sandbox", "codex-windows-sandbox-setup"],
  ["codex-windows-sandbox", "codex-command-runner"],
  ["codex-windows-sandbox-service", "codex-windows-sandbox-service"]
];
const destinationDirectory = path.join(root, "build-resources", "codex");
mkdirSync(destinationDirectory, { recursive: true });
for (const [packageName, binaryName] of targets) {
  const result = spawnSync(cargo, [
    "build", "--release", "--locked", "--manifest-path", path.join(workspace, "Cargo.toml"),
    "--package", packageName, "--bin", binaryName
  ], { cwd: root, stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  const built = path.join(workspace, "target", "release", `${binaryName}.exe`);
  if (!existsSync(built)) throw new Error(`Cargo succeeded but did not produce ${built}`);
  const destination = path.join(destinationDirectory, `${binaryName}.exe`);
  copyFileSync(built, destination);
  console.log(`Staged ${packageName} runtime: ${path.relative(root, destination)}`);
}
