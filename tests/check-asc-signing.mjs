// check:ascsign: the TestFlight job's App Store signing (native/scripts/asc-signing.mjs)
// against a stubbed App Store Connect API. No Apple account, no network.
//
// Holds: the API token is a valid ES256 JWT for the key; setup makes one
// DISTRIBUTION certificate and one IOS_APP_STORE profile per target, from the
// registered App IDs (exact identifiers only), and never asks for a
// development profile or a device; it switches exactly the two targets'
// Release configurations to manual Apple Distribution signing with their own
// profiles and leaves Debug and the project-level configurations alone; the
// push entitlement becomes production; export options name both profiles;
// a missing App ID fails before any certificate or profile is made; cleanup
// deletes every profile and revokes the certificate, even after a failed setup.
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { ascToken, patchProject, productionEntitlements, exportOptions, setup, cleanup, TARGETS } from "../native/scripts/asc-signing.mjs";

let failures = 0;
const ok = (cond, msg) => {
  if (!cond) {
    failures++;
    console.error("FAIL", msg);
  } else console.log("ok  ", msg);
};

// --- token ---
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const p8 = privateKey.export({ type: "pkcs8", format: "pem" });
const tok = ascToken({ keyId: "KEY1234567", issuerId: "issuer-uuid", p8, now: Date.UTC(2027, 0, 1) });
const [h, p, s] = tok.split(".");
const dec = (x) => JSON.parse(Buffer.from(x.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
ok(dec(h).alg === "ES256" && dec(h).kid === "KEY1234567", "token header names ES256 and the key id");
ok(dec(p).aud === "appstoreconnect-v1" && dec(p).iss === "issuer-uuid" && dec(p).exp - dec(p).iat === 900, "token payload: audience, issuer, 15 minutes");
ok(
  verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64")),
  "token signature verifies against the key",
);

// --- project patch ---
const pbx = readFileSync("native/ios/App/App.xcodeproj/project.pbxproj", "utf8");
const profiles = { app: "Called It CI app 1", widget: "Called It CI widget 1" };
const patched = patchProject(pbx, { teamId: "TEAM123456", profiles });
const blocks = [...patched.matchAll(/\/\* (Debug|Release) \*\/ = \{\s*isa = XCBuildConfiguration;[^{]*?buildSettings = \{([\s\S]*?)\n\t\t\t\};/g)];
for (const t of TARGETS) {
  const rel = blocks.find((b) => b[1] === "Release" && b[2].includes(`PRODUCT_BUNDLE_IDENTIFIER = ${t.bundleId};`));
  const dbg = blocks.find((b) => b[1] === "Debug" && b[2].includes(`PRODUCT_BUNDLE_IDENTIFIER = ${t.bundleId};`));
  ok(rel && /CODE_SIGN_STYLE = Manual;/.test(rel[2]) && !/CODE_SIGN_STYLE = Automatic;/.test(rel[2]), `${t.key} Release signs manually`);
  ok(rel && rel[2].includes(`PROVISIONING_PROFILE_SPECIFIER = "${profiles[t.key]}";`), `${t.key} Release uses its own profile`);
  ok(rel && rel[2].includes('CODE_SIGN_IDENTITY = "Apple Distribution";') && rel[2].includes("DEVELOPMENT_TEAM = TEAM123456;"), `${t.key} Release: Apple Distribution, team set`);
  ok(dbg && /CODE_SIGN_STYLE = Automatic;/.test(dbg[2]) && !/PROVISIONING_PROFILE_SPECIFIER/.test(dbg[2]), `${t.key} Debug untouched`);
}
ok((patched.match(/PROVISIONING_PROFILE_SPECIFIER/g) || []).length === 2, "exactly two configurations get a profile");
ok(patched.split("\n").length - pbx.split("\n").length === 2 * 3, "patch adds 3 net lines per target and removes nothing else");
let threw = false;
try {
  patchProject(pbx.replace("com.andyrbrett.calledit.widget;", "com.example.other;").replace("com.andyrbrett.calledit.widget;", "com.example.other;"), { teamId: "T", profiles });
} catch {
  threw = true;
}
ok(threw, "patch refuses a project where a target can't be found");

const ent = readFileSync("native/ios/App/App/App.entitlements", "utf8");
const entProd = productionEntitlements(ent);
ok(/<key>aps-environment<\/key>\s*<string>production<\/string>/.test(entProd) && entProd.includes("declared-age-range"), "push entitlement becomes production, the rest stays");
const eo = exportOptions({ teamId: "TEAM123456", profiles });
ok(eo.includes("<string>app-store-connect</string>") && eo.includes("<string>manual</string>") && TARGETS.every((t) => eo.includes(`<key>${t.bundleId}</key><string>${profiles[t.key]}</string>`)), "export options map both targets to their profiles");
let plutilOk = true;
try {
  execFileSync("python3", ["-c", "import plistlib,sys; plistlib.loads(open(sys.argv[1],'rb').read())", writeTmp(eo)]);
} catch {
  plutilOk = false;
}
ok(plutilOk, "export options parse as a plist");

function writeTmp(text) {
  const f = join(mkdtempSync(join(tmpdir(), "asc-")), "x.plist");
  writeFileSync(f, text);
  return f;
}

// --- setup / cleanup against a stub API ---
async function withStub(opts, fn) {
  const calls = [];
  let n = 0;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      const send = (code, obj) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(obj ? JSON.stringify(obj) : "");
      };
      if (req.method === "POST" && req.url === "/v1/certificates") return send(201, { data: { id: "CERT1", attributes: { certificateContent: Buffer.from("der").toString("base64") } } });
      if (req.method === "GET" && req.url.startsWith("/v1/bundleIds")) {
        const ids = [{ id: "B-prefix", attributes: { identifier: "com.andyrbrett.calledit.widgetx" } }, { id: "B-APP", attributes: { identifier: "com.andyrbrett.calledit" } }];
        if (!opts.noWidget) ids.push({ id: "B-WID", attributes: { identifier: "com.andyrbrett.calledit.widget" } });
        return send(200, { data: ids });
      }
      if (req.method === "POST" && req.url === "/v1/profiles") {
        n++;
        return send(201, { data: { id: `PROF${n}`, attributes: { uuid: `uuid-${n}`, profileContent: Buffer.from(`profile${n}`).toString("base64") } } });
      }
      if (req.method === "DELETE") return send(204);
      return send(404, { errors: [{ code: "NOT_FOUND", detail: req.url }] });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.ASC_API_BASE = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    await fn(calls);
  } finally {
    server.close();
  }
}

const keyDir = mkdtempSync(join(tmpdir(), "asc-key-"));
writeFileSync(join(keyDir, "AuthKey.p8"), p8);
Object.assign(process.env, { ASC_KEY_ID: "KEY1234567", ASC_ISSUER_ID: "issuer-uuid", ASC_KEY_PATH: join(keyDir, "AuthKey.p8"), APPLE_TEAM_ID: "TEAM123456", GITHUB_RUN_ID: "42" });

function freshProject() {
  const root = mkdtempSync(join(tmpdir(), "asc-proj-"));
  cpSync("native/ios/App/App.xcodeproj/project.pbxproj", join(root, "App.xcodeproj/project.pbxproj"), { recursive: true });
  cpSync("native/ios/App/App/App.entitlements", join(root, "App/App.entitlements"), { recursive: true });
  return root;
}
const fakeRun = (cmd, args) => {
  assert.equal(cmd, "openssl");
  writeFileSync(args[args.indexOf("-out") + 1], "-----BEGIN CERTIFICATE REQUEST-----\nAAAA\n-----END CERTIFICATE REQUEST-----\n");
};

await withStub({}, async (calls) => {
  const work = mkdtempSync(join(tmpdir(), "asc-work-"));
  const projectRoot = freshProject();
  const profileDir = mkdtempSync(join(tmpdir(), "asc-prof-"));
  await setup(work, { run: fakeRun, projectRoot, profileDirs: [profileDir] });
  const certPost = calls.find((c) => c.url === "/v1/certificates");
  ok(certPost && certPost.body.data.attributes.certificateType === "DISTRIBUTION", "setup asks for one DISTRIBUTION certificate");
  ok(calls.filter((c) => c.url === "/v1/certificates").length === 1, "only one certificate");
  const profPosts = calls.filter((c) => c.url === "/v1/profiles");
  ok(profPosts.length === 2 && profPosts.every((c) => c.body.data.attributes.profileType === "IOS_APP_STORE"), "two IOS_APP_STORE profiles");
  ok(
    profPosts.map((c) => c.body.data.relationships.bundleId.data.id).join() === "B-APP,B-WID",
    "profiles use the exact App IDs, never a prefix match",
  );
  ok(profPosts.every((c) => c.body.data.relationships.certificates.data[0].id === "CERT1" && !c.body.data.relationships.devices), "profiles carry the new certificate and no devices");
  ok(!calls.some((c) => /devices|IOS_APP_DEVELOPMENT|DEVELOPMENT"/.test(c.url + JSON.stringify(c.body))), "no device or development call");
  ok(calls.every((c) => /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(c.auth || "")), "every call carries a bearer token");
  ok(existsSync(join(profileDir, "uuid-1.mobileprovision")) && existsSync(join(profileDir, "uuid-2.mobileprovision")), "profiles installed by uuid");
  ok(readFileSync(join(projectRoot, "App.xcodeproj/project.pbxproj"), "utf8").includes('PROVISIONING_PROFILE_SPECIFIER = "Called It CI widget 42";'), "project patched with this run's profile names");
  ok(/production/.test(readFileSync(join(projectRoot, "App/App.entitlements"), "utf8")), "entitlements switched to production");
  ok(existsSync(join(work, "ExportOptions.plist")) && existsSync(join(work, "dist-key.pem")), "export options and key written to the work dir");
  const st = JSON.parse(readFileSync(join(work, "state.json"), "utf8"));
  ok(st.certificateId === "CERT1" && st.profileIds.join() === "PROF1,PROF2", "state records what to clean up");
  const before = calls.length;
  await cleanup(work);
  const del = calls.slice(before);
  ok(del.length === 3 && del.every((c) => c.method === "DELETE"), "cleanup makes three deletes");
  ok(del.map((c) => c.url).join() === "/v1/profiles/PROF1,/v1/profiles/PROF2,/v1/certificates/CERT1", "profiles deleted, then the certificate revoked");
});

await withStub({ noWidget: true }, async (calls) => {
  const work = mkdtempSync(join(tmpdir(), "asc-work-"));
  let err = null;
  try {
    await setup(work, { run: fakeRun, projectRoot: freshProject(), profileDirs: [mkdtempSync(join(tmpdir(), "asc-prof-"))] });
  } catch (e) {
    err = e;
  }
  ok(err && /com\.andyrbrett\.calledit\.widget isn't registered/.test(err.message), "a missing App ID stops setup with its name");
  ok(!calls.some((c) => c.method === "POST"), "a missing App ID stops setup before any certificate or profile is made");
  const before = calls.length;
  await cleanup(work);
  ok(calls.length === before, "nothing to clean up after that");
});

// A failure after the certificate exists still revokes it.
await withStub({}, async (calls) => {
  const work = mkdtempSync(join(tmpdir(), "asc-work-"));
  let err = null;
  try {
    await setup(work, { run: fakeRun, projectRoot: mkdtempSync(join(tmpdir(), "asc-empty-")), profileDirs: [mkdtempSync(join(tmpdir(), "asc-prof-"))] });
  } catch (e) {
    err = e;
  }
  ok(err, "setup fails when the project isn't there");
  const before = calls.length;
  await cleanup(work);
  const del = calls.slice(before).map((c) => c.url);
  ok(del.includes("/v1/certificates/CERT1") && del.includes("/v1/profiles/PROF1") && del.includes("/v1/profiles/PROF2"), "cleanup after a failed setup still revokes the certificate and deletes the profiles");
  process.exitCode = 0;
});

if (failures) {
  console.error(`check:ascsign: ${failures} failure(s)`);
  process.exit(1);
}
console.log("check:ascsign: all checks passed");
