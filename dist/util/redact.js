// Files that must never be read, indexed, or echoed into Claude's context.
// Matching is on the project-relative posix path.
export const SENSITIVE_PATTERNS = [
    ".env",
    ".env.*",
    "*.env",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.keystore",
    "id_rsa*",
    "id_ed25519*",
    "*.secret",
    "*secret*.json",
    "*credential*",
    "*.cookie",
    ".ROBLOSECURITY*",
    ".roblosecurity*",
    ".npmrc",
    ".pypirc",
    ".netrc",
    ".git-credentials",
    "auth.json",
    "service-account*.json",
];
export const ALWAYS_SKIP_DIRS = new Set([
    ".git",
    "node_modules",
    ".playermind",
    ".playermind-updates",
    ".rocore",
    ".rocore-updates",
    "Packages",
    "DevPackages",
    "ServerPackages",
    ".lune-cache",
    ".vscode",
    ".idea",
]);
const BLOB = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40,}={0,2}(?![A-Za-z0-9+/=])/g;
const SECRET_VALUE_PATTERNS = [
    /_\|WARNING:-DO-NOT-SHARE-THIS[^\s"']*/g, // .ROBLOSECURITY cookie
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    // long base64 blobs (Open Cloud keys look like this). The lookbehind makes
    // each run start once, so matching stays linear on hostile input.
    BLOB,
    /(?<=(?:api[_-]?key|token|secret|password|webhook)\s*[=:]\s*["'])[^"']{6,}(?=["'])/gi,
    /https:\/\/(?:discord(?:app)?\.com)\/api\/webhooks\/[^\s"']+/g,
];
/**
 * src/server/Services/Robbery/Handlers is a path, not a key. Only plain words count: letters,
 * no digits, and few capitals. A random key of 40 characters has capitals all over.
 */
function isPath(s) {
    return s.includes("/") && /^[A-Za-z/]+$/.test(s) && s.replace(/\//g, "").length >= 3.5 * (s.match(/[A-Z]/g) ?? []).length && s.split("/").every((p) => p.length <= 40);
}
/** Replace anything that looks like a credential before it leaves the engine. */
export function redact(text) {
    let out = text;
    for (const re of SECRET_VALUE_PATTERNS)
        out = out.replace(re, (hit) => re === BLOB && isPath(hit) ? hit : "[REDACTED]");
    return out;
}
export function isSensitiveField(key) {
    return /^(?:(?:access|refresh|auth|api|session|bearer|private)[_-]?)?(?:key|token|secret|password|passwd|cookie|authorization|webhook|credentials?)$/i.test(key);
}
/** Redact every string inside a JSON-like value (keys included) without re-parsing text. */
export function redactDeep(value, depth = 0) {
    if (depth > 20)
        return "[TOO DEEP]";
    if (typeof value === "string")
        return redact(value);
    if (Array.isArray(value))
        return value.map((v) => redactDeep(v, depth + 1));
    if (value && typeof value === "object") {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (k === "__proto__" || k === "constructor" || k === "prototype")
                continue;
            out[redact(k)] = isSensitiveField(k) ? "[REDACTED]" : redactDeep(v, depth + 1);
        }
        return out;
    }
    return value;
}
export function looksSecretBearing(text) {
    return SECRET_VALUE_PATTERNS.some((re) => {
        for (const hit of text.matchAll(re))
            if (re !== BLOB || !isPath(hit[0]))
                return true;
        return false;
    });
}
/**
 * Remove terminal control sequences from text that came from a project
 * (file names, strings in scripts). Keeps newlines and tabs. Used at every
 * place text leaves PlayerMind: CLI output, MCP text and Markdown reports.
 */
export function stripControl(s) {
    // ESC/CSI/OSC sequences first, then any remaining C0/C1 control characters
    return s
        .replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)?/g, "")
        .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}
