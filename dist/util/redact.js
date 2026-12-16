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
    "Packages",
    "DevPackages",
    "ServerPackages",
    ".lune-cache",
    ".vscode",
    ".idea",
]);
const SECRET_VALUE_PATTERNS = [
    /_\|WARNING:-DO-NOT-SHARE-THIS[^\s"']*/g, // .ROBLOSECURITY cookie
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\b[A-Za-z0-9+/]{40,}={0,2}(?![A-Za-z0-9+/=])/g, // long base64 blobs (Open Cloud keys look like this)
    /(?<=(?:api[_-]?key|token|secret|password|webhook)\s*[=:]\s*["'])[^"']{6,}(?=["'])/gi,
    /https:\/\/(?:discord(?:app)?\.com)\/api\/webhooks\/[^\s"']+/g,
];
/** Replace anything that looks like a credential before it leaves the engine. */
export function redact(text) {
    let out = text;
    for (const re of SECRET_VALUE_PATTERNS)
        out = out.replace(re, "[REDACTED]");
    return out;
}
export function looksSecretBearing(text) {
    return SECRET_VALUE_PATTERNS.some((re) => {
        re.lastIndex = 0;
        const hit = re.test(text);
        re.lastIndex = 0;
        return hit;
    });
}
