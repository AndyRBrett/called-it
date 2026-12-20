#!/usr/bin/env node
// App Store signing for the TestFlight job (.github/workflows/ios-testflight.yml),
// with no Mac and no registered device.
//
// `setup` makes a fresh key and an Apple Distribution certificate through the
// App Store Connect API, App Store provisioning profiles for the app and its
// widget, and switches the two targets' Release configurations to manual
// signing with those profiles. `cleanup` deletes the profiles and revokes the
// certificate, so nothing outlives the run: Apple allows only a few
// distribution certificates, and a build already uploaded keeps working after
// its certificate is revoked (Apple re-signs App Store and TestFlight builds).
//
// Development signing is never used, so the team needs no registered device.
//
//   node native/scripts/asc-signing.mjs setup   <workdir>
//   node native/scripts/asc-signing.mjs cleanup <workdir>
//
// Reads ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (the .p8) and APPLE_TEAM_ID
// from the environment. ASC_API_BASE overrides the API host (tests only).
// Never prints a key, a certificate or a token.

import { execFileSync } from "node:child_process";
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const TARGETS = [
  { key: "app", bundleId: "com.andyrbrett.calledit" },
  { key: "widget", bundleId: "com.andyrbrett.calledit.widget" },
];

const API = () => (process.env.ASC_API_BASE || "https://api.appstoreconnect.apple.com/v1").replace(/\/$/, "");

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

// An App Store Connect API token: ES256, 15 minutes (Apple's limit is 20).
export function ascToken({ keyId, issuerId, p8, now = Date.now() }) {
  const header = { alg: "ES256", kid: keyId, typ: "JWT" };
  const iat = Math.floor(now / 1000);
  const payload = { iss: issuerId, iat, exp: iat + 15 * 60, aud: "appstoreconnect-v1" };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = sign("sha256", Buffer.from(data), { key: createPrivateKey(p8), dsaEncoding: "ieee-p1363" });
  return `${data}.${b64url(sig)}`;
}

async function api(token, method, path, body) {
  const res = await fetch(API() + path, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    // Apple's errors name what failed; they never echo the token or the key.
    let detail = text.slice(0, 600);
    try {
      detail = (JSON.parse(text).errors || []).map((e) => `${e.code}: ${e.detail || e.title}`).join("; ") || detail;
    } catch {
      /* keep the raw text */
    }
    throw new Error(`App Store Connect ${method} ${path.split("?")[0]} answered ${res.status}: ${detail}`);
  }
  return text ? JSON.parse(text) : {};
}

// Switch each target's Release configuration to manual signing with its own
// profile. Matches a configuration block by its PRODUCT_BUNDLE_IDENTIFIER and
// `name = Release`, and refuses to go on unless both targets were found, so a
// project change can't silently ship an unsigned or wrongly signed build.
export function patchProject(pbx, { teamId, profiles }) {
  let found = 0;
  const out = pbx.replace(
    /(\/\* Release \*\/ = \{\s*isa = XCBuildConfiguration;[^{]*?buildSettings = \{)([\s\S]*?)(\n\t\t\t\};\s*name = Release;)/g,
    (whole, head, settings, tail) => {
      const m = settings.match(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/);
      const t = m && TARGETS.find((x) => x.bundleId === m[1].trim());
      if (!t) return whole;
      found++;
      let s = settings
        .replace(/\n\t\t\t\tCODE_SIGN_STYLE = [^;]+;/, "")
        .replace(/\n\t\t\t\tCODE_SIGN_IDENTITY = [^;]+;/, "")
        .replace(/\n\t\t\t\t"CODE_SIGN_IDENTITY\[sdk=iphoneos\*\]" = [^;]+;/, "")
        .replace(/\n\t\t\t\tDEVELOPMENT_TEAM = [^;]+;/, "")
        .replace(/\n\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = [^;]+;/, "");
      s +=
        `\n\t\t\t\tCODE_SIGN_IDENTITY = "Apple Distribution";` +
        `\n\t\t\t\tCODE_SIGN_STYLE = Manual;` +
        `\n\t\t\t\tDEVELOPMENT_TEAM = ${teamId};` +
        `\n\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = "${profiles[t.key]}";`;
      return head + s + tail;
    },
  );
  if (found !== TARGETS.length) throw new Error(`expected ${TARGETS.length} Release configurations to sign, found ${found}`);
  return out;
}

// The App Store profile carries the production push environment; a build
// signed with `development` in its entitlements is refused at export.
export function productionEntitlements(plist) {
  if (!/<key>aps-environment<\/key>\s*<string>[^<]*<\/string>/.test(plist)) throw new Error("aps-environment not found in App.entitlements");
  return plist.replace(/(<key>aps-environment<\/key>\s*<string>)[^<]*(<\/string>)/, "$1production$2");
}

export function exportOptions({ teamId, profiles }) {
  const map = TARGETS.map((t) => `\t\t<key>${t.bundleId}</key><string>${profiles[t.key]}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>method</key><string>app-store-connect</string>
\t<key>destination</key><string>upload</string>
\t<key>teamID</key><string>${teamId}</string>
\t<key>signingStyle</key><string>manual</string>
\t<key>signingCertificate</key><string>Apple Distribution</string>
\t<key>provisioningProfiles</key>
\t<dict>
${map}
\t</dict>
\t<key>uploadSymbols</key><true/>
\t<key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
`;
}

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

function tokenFromEnv() {
  return ascToken({ keyId: env("ASC_KEY_ID"), issuerId: env("ASC_ISSUER_ID"), p8: readFileSync(env("ASC_KEY_PATH"), "utf8") });
}

export async function setup(dir, { run = execFileSync, projectRoot = "native/ios/App", profileDirs } = {}) {
  mkdirSync(dir, { recursive: true });
  const teamId = env("APPLE_TEAM_ID");
  const token = tokenFromEnv();
  const state = { certificateId: null, profileIds: [] };
  const save = () => writeFileSync(join(dir, "state.json"), JSON.stringify(state));
  save();

  // 1. Both App IDs must be registered before anything is made.
  const ids = TARGETS.map((t) => t.bundleId).join(",");
  const found = await api(token, "GET", `/bundleIds?filter[identifier]=${encodeURIComponent(ids)}&limit=50`);
  const bundles = {};
  for (const t of TARGETS) {
    const b = (found.data || []).find((x) => x.attributes && x.attributes.identifier === t.bundleId);
    if (!b) throw new Error(`App ID ${t.bundleId} isn't registered (Certificates, IDs & Profiles → Identifiers)`);
    bundles[t.key] = b.id;
  }

  // 2. A fresh key and a certificate request for it. The key stays on the runner.
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  writeFileSync(join(dir, "dist-key.pem"), keyPem, { mode: 0o600 });
  run("openssl", ["req", "-new", "-key", join(dir, "dist-key.pem"), "-subj", "/CN=Called It CI/O=Called It", "-out", join(dir, "dist.csr")]);
  const csr = readFileSync(join(dir, "dist.csr"), "utf8");

  // 3. The Apple Distribution certificate.
  const cert = await api(token, "POST", "/certificates", {
    data: { type: "certificates", attributes: { certificateType: "DISTRIBUTION", csrContent: csr } },
  });
  state.certificateId = cert.data.id;
  save();
  writeFileSync(join(dir, "dist.cer"), Buffer.from(cert.data.attributes.certificateContent, "base64"));

  // 4. An App Store profile for each target. No devices: App Store profiles take none.
  const runTag = process.env.GITHUB_RUN_ID || String(Date.now());
  const profiles = {};
  const dirs = profileDirs || [
    join(homedir(), "Library/MobileDevice/Provisioning Profiles"),
    join(homedir(), "Library/Developer/Xcode/UserData/Provisioning Profiles"),
  ];
  for (const t of TARGETS) {
    const name = `Called It CI ${t.key} ${runTag}`;
    const p = await api(token, "POST", "/profiles", {
      data: {
        type: "profiles",
        attributes: { name, profileType: "IOS_APP_STORE" },
        relationships: {
          bundleId: { data: { type: "bundleIds", id: bundles[t.key] } },
          certificates: { data: [{ type: "certificates", id: state.certificateId }] },
        },
      },
    });
    state.profileIds.push(p.data.id);
    save();
    const content = Buffer.from(p.data.attributes.profileContent, "base64");
    for (const d of dirs) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, `${p.data.attributes.uuid}.mobileprovision`), content);
    }
    profiles[t.key] = name;
  }

  // 5. Sign the archive with them, and export with the same profiles.
  const pbxPath = join(projectRoot, "App.xcodeproj/project.pbxproj");
  writeFileSync(pbxPath, patchProject(readFileSync(pbxPath, "utf8"), { teamId, profiles }));
  const entPath = join(projectRoot, "App/App.entitlements");
  writeFileSync(entPath, productionEntitlements(readFileSync(entPath, "utf8")));
  writeFileSync(join(dir, "ExportOptions.plist"), exportOptions({ teamId, profiles }));
  console.log(`Signing ready: certificate and ${state.profileIds.length} App Store profiles made for this run.`);
  return { state, profiles };
}

export async function cleanup(dir) {
  const path = join(dir, "state.json");
  if (!existsSync(path)) {
    console.log("Nothing to clean up.");
    return;
  }
  const state = JSON.parse(readFileSync(path, "utf8"));
  const token = tokenFromEnv();
  const failures = [];
  for (const id of state.profileIds || []) {
    try {
      await api(token, "DELETE", `/profiles/${id}`);
    } catch (e) {
      failures.push(e.message);
    }
  }
  if (state.certificateId) {
    try {
      await api(token, "DELETE", `/certificates/${state.certificateId}`);
    } catch (e) {
      failures.push(e.message);
    }
  }
  if (failures.length) {
    // A leftover certificate counts against Apple's small limit: say so loudly.
    for (const f of failures) console.log(`::warning::Cleanup: ${f}`);
    process.exitCode = 1;
  } else {
    console.log("Removed this run's profiles and revoked its certificate.");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, dir] = process.argv.slice(2);
  const fn = { setup, cleanup }[cmd];
  if (!fn || !dir) {
    console.error("usage: asc-signing.mjs setup|cleanup <workdir>");
    process.exit(2);
  }
  fn(dir).catch((e) => {
    console.error(`::error::${e.message}`);
    process.exit(1);
  });
}
