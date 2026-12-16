// A small, dependency-free gitignore matcher. It covers the syntax real
// Roblox repos use: globs (*, **, ?, [..]), leading "/" anchors,
// trailing "/" for directories, "!" negation and "#" comments.
function globToRegex(glob, anchored) {
    let re = "";
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === "*") {
            if (glob[i + 1] === "*") {
                // "**/" matches zero or more directories, "/**" matches everything below
                if (glob[i + 2] === "/") {
                    re += "(?:.*/)?";
                    i += 2;
                }
                else {
                    re += ".*";
                    i += 1;
                }
            }
            else {
                re += "[^/]*";
            }
        }
        else if (c === "?") {
            re += "[^/]";
        }
        else if (c === "[") {
            const end = glob.indexOf("]", i + 1);
            if (end === -1) {
                re += "\\[";
            }
            else {
                let cls = glob.slice(i + 1, end).replace(/\\/g, "\\\\");
                if (cls.startsWith("!"))
                    cls = "^" + cls.slice(1);
                re += `[${cls}]`;
                i = end;
            }
        }
        else if (c === "\\" && i + 1 < glob.length) {
            re += escapeRegex(glob[i + 1]);
            i += 1;
        }
        else {
            re += escapeRegex(c);
        }
    }
    const prefix = anchored ? "^" : "^(?:.*/)?";
    return new RegExp(`${prefix}${re}(?:/.*)?$`);
}
function escapeRegex(s) {
    return s.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}
export function parseIgnore(text, base = "") {
    const rules = [];
    for (const rawLine of text.split(/\r?\n/)) {
        let line = rawLine.replace(/(?<!\\)\s+$/, "");
        if (!line || line.startsWith("#"))
            continue;
        let negate = false;
        if (line.startsWith("!")) {
            negate = true;
            line = line.slice(1);
        }
        else if (line.startsWith("\\!") || line.startsWith("\\#")) {
            line = line.slice(1);
        }
        let dirOnly = false;
        if (line.endsWith("/")) {
            dirOnly = true;
            line = line.slice(0, -1);
        }
        if (!line)
            continue;
        // A slash anywhere except the end anchors the pattern to the rule's base.
        const anchored = line.includes("/");
        if (line.startsWith("/"))
            line = line.slice(1);
        rules.push({ negate, dirOnly, regex: globToRegex(line, anchored), base });
    }
    return rules;
}
export class IgnoreMatcher {
    rules = [];
    add(text, base = "") {
        this.rules.push(...parseIgnore(text, base));
        return this;
    }
    addPatterns(patterns, base = "") {
        return this.add(patterns.join("\n"), base);
    }
    /** @param rel posix path relative to project root */
    ignores(rel, isDir) {
        let ignored = false;
        for (const rule of this.rules) {
            let subject = rel;
            if (rule.base) {
                if (!rel.startsWith(rule.base + "/"))
                    continue;
                subject = rel.slice(rule.base.length + 1);
            }
            if (rule.dirOnly && !isDir) {
                // dir-only rule still ignores files *inside* a matching dir
                const parts = subject.split("/");
                let hit = false;
                for (let i = 1; i < parts.length; i++) {
                    if (rule.regex.test(parts.slice(0, i).join("/"))) {
                        hit = true;
                        break;
                    }
                }
                if (!hit)
                    continue;
                ignored = !rule.negate;
                continue;
            }
            if (rule.regex.test(subject))
                ignored = !rule.negate;
        }
        return ignored;
    }
}
