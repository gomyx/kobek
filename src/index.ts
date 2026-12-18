// kobek: wildcard scan
// Scans zone-file records for wildcard and CNAME problems.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const VERSION = "0.3.6";

export type Status = "pass" | "note" | "repair";
export interface Record_ { record: number; status: Status; text: string; why?: string; fixed: string }
interface Rec { name: string; type: string; value: string; line: string }

const TARGET_TYPES = new Set(["CNAME", "NS", "MX", "PTR"]);

/** Parse "name [ttl] [IN] TYPE value"; a leading blank inherits the previous name. */
export function parseRecord(line: string, prev: string): Rec | null {
  const t = line.replace(/;.*$/, "");
  if (!t.trim() || t.trim().startsWith("$")) return null;
  const toks = t.trim().split(/\s+/);
  let name = prev;
  if (!/^\s/.test(t)) name = (toks.shift() as string).toLowerCase();
  while (toks.length && (/^\d+$/.test(toks[0]) || toks[0].toUpperCase() === "IN")) toks.shift();
  if (!toks.length) return null;
  return { name, type: toks[0].toUpperCase(), value: toks.slice(1).join(" "), line: line.trim() };
}

export function analyze(text: string, limit = Infinity, failFast = false): Record_[] {
  const recs: Rec[] = [];
  let prev = "";
  for (const l of text.split(/\r?\n/)) {
    const r = parseRecord(l, prev);
    if (r) { recs.push(r); prev = r.name; }
  }
  const out: Record_[] = [];
  for (const r of recs) {
    if (out.length >= limit) break;
    let status: Status = "pass", why: string | undefined, fixed = r.line;
    if (r.name.startsWith("*.")) {
      const zone = r.name.slice(1); // ".example.com."
      const shadow = recs.find((o) => !o.name.startsWith("*") && o.name.endsWith(zone) && !recs.some((x) => x.name === o.name && x.type === r.type));
      if (shadow) { status = "note"; why = `${shadow.name} exists without ${r.type}, so the wildcard will not answer for it`; }
    }
    if (r.type === "CNAME" && recs.some((o) => o.name === r.name && o.type !== "CNAME" && o.type !== "RRSIG")) {
      status = "note"; why = "CNAME shares its name with other records";
    }
    if (status === "pass" && TARGET_TYPES.has(r.type)) {
      const target = r.value.split(/\s+/).pop() ?? "";
      if (/[A-Za-z].*\.[A-Za-z]+$/.test(target) && !target.endsWith(".")) {
        status = "repair"; why = "target has no trailing dot";
        fixed = r.line.replace(/(\S+)\s*$/, "$1.");
      }
    }
    out.push({ record: out.length + 1, status, text: r.line, why, fixed });
    if (failFast && status !== "pass") break;
  }
  return out;
}

export function run(argv: string[]): number {
  let stdin = false, failFast = false, write = false, silent = false, limit = Infinity;
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-") stdin = true;
    else if (a === "--fail-fast") failFast = true;
    else if (a === "--write") write = true;
    else if (a === "--silent") silent = true;
    else if (a === "--limit") {
      limit = Number(argv[++i]);
      if (!Number.isInteger(limit) || limit < 1) { console.error("kobek: --limit needs a positive integer"); return 2; }
    } else if (a.startsWith("--")) { console.error("kobek: unknown flag " + a); return 2; }
    else paths.push(a);
  }
  if (!stdin && paths.length !== 1) { console.error("usage: kobek [--fail-fast] [--silent] [--write] [--limit N] FILE|-"); return 2; }
  let text: string;
  try { text = readFileSync(stdin ? 0 : paths[0], "utf8"); }
  catch (e) { console.error("kobek: cannot read input: " + (e as Error).message); return 2; }
  const found = analyze(text, limit, failFast);
  if (!silent) for (const f of found) console.log(`kobek [${f.status}] record #${f.record}: ${f.text.slice(0, 70)}${f.why ? " (" + f.why + ")" : ""}`);
  if (write && !stdin) writeFileSync(paths[0] + ".fixed", found.map((f) => f.fixed + "\n").join(""));
  return found.some((f) => f.status !== "pass") ? 1 : 0;
}

export function selfTest(): void {
  const eq = (a: unknown, b: unknown) => { if (a !== b) throw new Error(`expected ${String(b)}, got ${String(a)}`); };
  const st = (t: string) => analyze(t).map((f) => f.status).join(",");
  eq(parseRecord("www 300 IN A 192.0.2.1", "")?.type, "A");
  eq(parseRecord("  IN TXT \"x\"", "www")?.name, "www");
  eq(parseRecord("$TTL 300", ""), null);
  eq(st("*.x.test. A 192.0.2.1\nwww.x.test. A 192.0.2.2\n"), "pass,pass");
  eq(st("*.x.test. A 192.0.2.1\nwww.x.test. TXT \"hi\"\n"), "note,pass");
  eq(st("a.x.test. CNAME b.x.test.\na.x.test. A 192.0.2.1\n"), "note,pass");
  eq(analyze("a CNAME target.example.com\n")[0].fixed, "a CNAME target.example.com.");
  eq(st("a CNAME target\n"), "pass");
  eq(analyze("a A 1\nb A 2\nc A 3\n", 2).length, 2);
  eq(run([]), 2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (process.argv.includes("--self-test")) { selfTest(); console.log("self-test ok"); process.exit(0); }
  process.exit(run(process.argv.slice(2)));
}
