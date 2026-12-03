// Lint only files changed vs HEAD (staged, unstaged, untracked). Fast gate check; full `npm run lint` stays in CI.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
const files = [
  ...git("diff", "--name-only", "--diff-filter=ACMR", "HEAD"),
  ...git("ls-files", "--others", "--exclude-standard"),
].filter((f, i, all) => all.indexOf(f) === i && /\.(m?[jt]sx?|vue)$/.test(f) && existsSync(f));

if (!files.length) {
  console.log("lint-changed: no changed lintable files");
  process.exit(0);
}
const r = spawnSync("npx", ["eslint", "--no-warn-ignored", ...files], { stdio: "inherit", shell: true });
process.exit(r.status ?? 1);
