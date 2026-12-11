import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// scripts/ensure-push-keys.sh is what gives an existing install its web push
// keys, called from scripts/rebuild.sh (how a production box is redeployed) and
// scripts/deploy.sh. It edits .env, which holds every secret the app has, so it
// is tested the way it will run: the real scripts, in a scratch directory, with
// a stand-in `docker` on the PATH. No Docker, no database.
// See docs/plans/push-notifications-plan.md (D10).

const REPO = process.cwd();
const hasSha256sum = spawnSync("sha256sum", ["--version"]).status === 0;

let dir: string;
let log: string;
let validKeys: string;

beforeAll(() => {
  // The real generator's output, so the stand-in returns exactly what the image would.
  validKeys = execFileSync("node", ["scripts/generate-vapid-keys.mjs", "--env"], { cwd: REPO, encoding: "utf8" });
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "orchard-keys-"));
  mkdirSync(path.join(dir, "scripts"));
  mkdirSync(path.join(dir, "bin"));
  for (const name of ["ensure-push-keys.sh", "rebuild.sh"]) {
    copyFileSync(path.join(REPO, "scripts", name), path.join(dir, "scripts", name));
  }
  writeFileSync(path.join(dir, "keys.txt"), validKeys);
  log = path.join(dir, "docker.log");
  writeFileSync(log, "");
  // `docker compose run` is the only call that returns anything; everything else
  // just succeeds and is written to the log so tests can see what was asked for.
  writeFileSync(
    path.join(dir, "bin", "docker"),
    `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DOCKER_LOG"
if [ "\${1:-}" = compose ] && [ "\${2:-}" = run ]; then
  case "\${FAKE_DOCKER_MODE:-ok}" in
    ok) cat "$FAKE_KEYS_FILE" ;;
    noisy) echo "Container orchard-app-run-1 Creating"; cat "$FAKE_KEYS_FILE"; echo "Container removed" ;;
    junk) echo "VAPID_PUBLIC_KEY=short"; echo "VAPID_PRIVATE_KEY=alsoshort" ;;
    garbage) echo "Error: no such file scripts/generate-vapid-keys.mjs" ;;
    fail) echo "boom" >&2; exit 1 ;;
  esac
fi
exit 0
`,
    { mode: 0o755 },
  );
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

// rebuild.sh only asks git for the commit it is deploying, and the test image
// (node:22-bookworm-slim, like production's) has no git, so a stand-in answers.
function installFakeGit() {
  writeFileSync(
    path.join(dir, "bin", "git"),
    `#!/usr/bin/env bash
[ "\${1:-}" = rev-parse ] && [ "\${2:-}" = HEAD ] && { echo 0123456789abcdef0123456789abcdef01234567; exit 0; }
exit 1
`,
    { mode: 0o755 },
  );
}

function run(script: string, mode = "ok") {
  const result = spawnSync("bash", [path.join(dir, "scripts", script)], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
      FAKE_DOCKER_LOG: log,
      FAKE_DOCKER_MODE: mode,
      FAKE_KEYS_FILE: path.join(dir, "keys.txt"),
    },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const env = () => readFileSync(path.join(dir, ".env"), "utf8");
const dockerCalls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
const lines = (name: string) => env().split("\n").filter((l) => l.startsWith(`${name}=`));

describe("ensure-push-keys.sh", () => {
  it("adds a key pair to an .env that has none, keeping everything else", () => {
    writeFileSync(path.join(dir, ".env"), "DOMAIN=orchard.example.org\nSESSION_SECRET=keep-me\n");
    const result = run("ensure-push-keys.sh");

    expect(result.status).toBe(0);
    expect(env()).toContain("DOMAIN=orchard.example.org\nSESSION_SECRET=keep-me\n");
    const [pub, priv] = validKeys.trim().split("\n");
    expect(lines("VAPID_PUBLIC_KEY")).toEqual([pub]);
    expect(lines("VAPID_PRIVATE_KEY")).toEqual([priv]);
    // Runs the generator inside the app image, without starting the database.
    expect(dockerCalls()).toEqual(["compose run --rm -T --no-deps --entrypoint node app scripts/generate-vapid-keys.mjs --env"]);
  });

  it("leaves a usable pair alone and never calls docker", () => {
    const before = "A=1\nVAPID_PUBLIC_KEY=existingpublic\nVAPID_PRIVATE_KEY=existingprivate\nB=2\n";
    writeFileSync(path.join(dir, ".env"), before);
    const result = run("ensure-push-keys.sh");

    expect(result.status).toBe(0);
    expect(env()).toBe(before);
    expect(dockerCalls()).toEqual([]);
  });

  it("replaces the blank placeholders from .env.example without duplicating them or losing VAPID_SUBJECT", () => {
    writeFileSync(path.join(dir, ".env"), "A=1\nVAPID_PUBLIC_KEY=\nVAPID_PRIVATE_KEY=\nVAPID_SUBJECT=mailto:me@example.org\nB=2\n");
    expect(run("ensure-push-keys.sh").status).toBe(0);

    expect(lines("VAPID_PUBLIC_KEY")).toHaveLength(1);
    expect(lines("VAPID_PRIVATE_KEY")).toHaveLength(1);
    expect(lines("VAPID_PUBLIC_KEY")[0]).not.toBe("VAPID_PUBLIC_KEY=");
    expect(env()).toContain("VAPID_SUBJECT=mailto:me@example.org\n");
    expect(env()).toContain("A=1\n");
    expect(env()).toContain("B=2\n");
  });

  it("replaces a half-set pair, which could never have worked", () => {
    writeFileSync(path.join(dir, ".env"), "VAPID_PUBLIC_KEY=onlythepublicone\nA=1\n");
    expect(run("ensure-push-keys.sh").status).toBe(0);
    const [pub, priv] = validKeys.trim().split("\n");
    expect(lines("VAPID_PUBLIC_KEY")).toEqual([pub]);
    expect(lines("VAPID_PRIVATE_KEY")).toEqual([priv]);
  });

  it("does not glue the keys onto an .env whose last line has no newline", () => {
    writeFileSync(path.join(dir, ".env"), "A=1\nLAST=value");
    expect(run("ensure-push-keys.sh").status).toBe(0);
    expect(env()).toContain("LAST=value\n");
    expect(lines("LAST")).toEqual(["LAST=value"]);
    expect(lines("VAPID_PUBLIC_KEY")).toHaveLength(1);
  });

  it("keeps the file's permissions", () => {
    writeFileSync(path.join(dir, ".env"), "A=1\n");
    chmodSync(path.join(dir, ".env"), 0o600);
    expect(run("ensure-push-keys.sh").status).toBe(0);
    expect(statSync(path.join(dir, ".env")).mode & 0o777).toBe(0o600);
  });

  it("leaves no temporary files behind", () => {
    writeFileSync(path.join(dir, ".env"), "A=1\n");
    run("ensure-push-keys.sh");
    run("ensure-push-keys.sh", "fail");
    expect(execFileSync("ls", ["-A", dir], { encoding: "utf8" }).split("\n").filter((f) => f.startsWith(".env."))).toEqual([]);
  });

  it("keeps only the two key lines when docker prints other things on stdout", () => {
    writeFileSync(path.join(dir, ".env"), "A=1\n");
    expect(run("ensure-push-keys.sh", "noisy").status).toBe(0);
    expect(env()).not.toContain("Container");
    expect(lines("VAPID_PUBLIC_KEY")).toHaveLength(1);
    expect(lines("VAPID_PRIVATE_KEY")).toHaveLength(1);
  });

  it.each([
    ["docker fails (an image that predates the generator, or no daemon)", "fail"],
    ["the generator's output isn't a key pair", "junk"],
    ["docker prints an error instead of keys", "garbage"],
  ])("when %s: exits 1, says so, and does not touch .env", (_name, mode) => {
    const before = "A=1\nVAPID_PUBLIC_KEY=\nB=2\n";
    writeFileSync(path.join(dir, ".env"), before);
    const result = run("ensure-push-keys.sh", mode);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("push stays off");
    expect(env()).toBe(before);
  });

  it("does nothing when there is no .env yet", () => {
    const result = run("ensure-push-keys.sh");
    expect(result.status).toBe(0);
    expect(existsSync(path.join(dir, ".env"))).toBe(false);
    expect(dockerCalls()).toEqual([]);
  });

  it("never prints the keys", () => {
    writeFileSync(path.join(dir, ".env"), "A=1\n");
    const result = run("ensure-push-keys.sh");
    const [pub, priv] = validKeys.trim().split("\n").map((l) => l.split("=")[1]);
    expect(result.stdout + result.stderr).not.toContain(pub);
    expect(result.stdout + result.stderr).not.toContain(priv);
  });
});

// The real rebuild.sh, in a scratch directory, replaying what a production box
// does: an install that predates push, redeployed with the new code. It reads
// content hashes with sha256sum, which macOS doesn't ship, so it is skipped
// where that is missing; the suite runs it inside the Linux test container.
describe.skipIf(!hasSha256sum)("rebuild.sh gives an existing install its keys", () => {
  beforeEach(() => {
    installFakeGit();
    for (const [file, text] of [
      ["Dockerfile", "FROM scratch\n"],
      ["docker-compose.yml", "services: {}\n"],
      ["Caddyfile", ":80\n"],
      ["package.json", "{}\n"],
      ["scripts/generate-vapid-keys.mjs", "// stand-in\n"],
      [".env", "DOMAIN=orchard.example.org\nSESSION_SECRET=keep-me\n"],
    ] as const) {
      writeFileSync(path.join(dir, file), text);
    }
  });

  const up = () => dockerCalls().filter((c) => c === "compose up -d");
  const pulls = () => dockerCalls().filter((c) => c.startsWith("compose pull"));
  const generations = () => dockerCalls().filter((c) => c.startsWith("compose run"));

  it("generates the keys on the next redeploy, restarts the app to pick them up, and is quiet after that", () => {
    // 1. The box as it is today: deployed before push existed, so no keys. The
    //    generator can't run yet (the image predates it), which must not break the deploy.
    const first = run("rebuild.sh", "fail");
    expect(first.status).toBe(0);
    expect(env()).not.toContain("VAPID_PRIVATE_KEY=");
    expect(pulls()).toHaveLength(1);

    // 2. Redeployed with the new image: nothing else changed, but .env gains keys,
    //    so the app must be recreated to read them, and the image isn't pulled again.
    writeFileSync(log, "");
    const second = run("rebuild.sh", "ok");
    expect(second.status).toBe(0);
    expect(generations()).toHaveLength(1);
    expect(pulls()).toHaveLength(0);
    expect(up()).toHaveLength(1);
    expect(lines("VAPID_PRIVATE_KEY")).toHaveLength(1);
    expect(env()).toContain("SESSION_SECRET=keep-me\n");

    // 3. And again: the keys are there, .env is what the state file recorded, so
    //    nothing happens, and the keys are not generated twice.
    writeFileSync(log, "");
    const keysBefore = env();
    const third = run("rebuild.sh", "ok");
    expect(third.status).toBe(0);
    expect(third.stderr + third.stdout).toContain("Nothing changed");
    expect(dockerCalls()).toEqual([]);
    expect(env()).toBe(keysBefore);
  });

  it("still deploys when the keys can't be made", () => {
    const result = run("rebuild.sh", "fail");
    expect(result.status).toBe(0);
    expect(up()).toHaveLength(1);
    expect(result.stderr).toContain("push stays off");
  });
});
