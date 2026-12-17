import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const write = (path, contents) => {
  const absolutePath = resolve(root, path);
  if (readFileSync(absolutePath, "utf8") !== contents) {
    writeFileSync(absolutePath, contents);
  }
};

const packageJson = JSON.parse(read("package.json"));
const version = packageJson.version;
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`Invalid package.json version: ${version}`);
}

const packageLock = JSON.parse(read("package-lock.json"));
if (!packageLock.packages?.[""]) {
  throw new Error("package-lock.json is missing the root package entry.");
}
packageLock.version = version;
packageLock.packages[""].version = version;
write("package-lock.json", `${JSON.stringify(packageLock, null, 2)}\n`);

const tauriConfig = JSON.parse(read("src-tauri/tauri.conf.json"));
tauriConfig.version = version;
write("src-tauri/tauri.conf.json", `${JSON.stringify(tauriConfig, null, 2)}\n`);

const lineEnding = read("src-tauri/Cargo.toml").includes("\r\n") ? "\r\n" : "\n";
let inPackageSection = false;
let updatedPackageVersion = false;
const cargoToml = read("src-tauri/Cargo.toml")
  .split(/\r?\n/)
  .map((line) => {
    if (/^\s*\[/.test(line)) {
      inPackageSection = line.trim() === "[package]";
    }
    if (inPackageSection && /^version\s*=/.test(line)) {
      updatedPackageVersion = true;
      return `version = "${version}"`;
    }
    return line;
  })
  .join(lineEnding);
if (!updatedPackageVersion) {
  throw new Error("src-tauri/Cargo.toml is missing the package version.");
}
write("src-tauri/Cargo.toml", cargoToml);

const cargoLock = read("src-tauri/Cargo.lock");
const packageLockEntry =
  /(\[\[package\]\]\r?\nname = "berzh-reader"\r?\nversion = ")[^"]+(")/;
if (!packageLockEntry.test(cargoLock)) {
  throw new Error('src-tauri/Cargo.lock is missing the "berzh-reader" package.');
}
write(
  "src-tauri/Cargo.lock",
  cargoLock.replace(
    packageLockEntry,
    (_match, prefix, suffix) => `${prefix}${version}${suffix}`,
  ),
);

console.log(`Synchronized app version ${version} across Tauri manifests and lockfiles.`);
