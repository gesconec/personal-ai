import { execFileSync } from "node:child_process";
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
for (const file of files) {
  const body = execFileSync("git", ["show", ":" + file], { encoding: "utf8" });
  if (
    /(?:sk-[a-zA-Z0-9_-]{20,}|gh[pousr]_[a-zA-Z0-9]{25,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|(?:API_KEY|API_SECRET|BACKUP_KEY)\s*=\s*["']?[\w+/-]{20,})/.test(
      body,
    )
  ) {
    console.error("Possible credential in", file);
    process.exitCode = 1;
  }
}
console.log("Checked files:", files.length);
