# kobek

kobek is a TypeScript utility that inspects DNS records for wildcard scan issues and returns a precise exit code.

kobek - wildcard scan for DNS records, in TypeScript


## Documentation

- [Usage guide](./USAGE.md): commands, flags and exit codes
- [Design notes](./DESIGN.md): scope and the decisions behind the output format
- [FAQ](./FAQ.md): common questions about wildcard scan
- [Changelog](./CHANGELOG.md): what changed in each release
- [Examples](./EXAMPLES.md): sample inputs and the reports they produce
- [Releases](https://github.com/gomyx/kobek/releases) and [wiki](https://github.com/gomyx/kobek/wiki)

## Running it

```sh
node --experimental-strip-types src/index.ts example.zone
```

From code:

```ts
import { run } from "./index";

process.exitCode = run(["--write", "sample.dns"]);
```

Exit codes: 0 clean, 1 findings, 2 unreadable input.

## Motivation

Wildcard records surprise people. A wildcard answers only for names that do not exist at all, so once someone adds an explicit `www` record of a different type, queries for `www` stop reaching the wildcard's address. A CNAME has the opposite problem: it may not share a name with any other record. kobek reads zone-file style records and reports both.

## Getting it

```sh
npm install github:gomyx/kobek
```

Single file, standard library only. Works on Node 20 or newer. The tool is `src/index.ts`.

## Input format

kobek reads master-file style lines: `name [ttl] [IN] TYPE value`. A line that starts with whitespace reuses the previous line's name. Everything after a `;` is a comment, and `$ORIGIN` and `$TTL` lines are skipped. Names are compared case-insensitively and exactly as written, so use fully qualified names (with the trailing dot) for the checks that compare names to work. Records are numbered from 1, counting only real records.

```text
$ORIGIN example.test.
$TTL 300
*.example.test.   300 IN A     192.0.2.10
www.example.test. 300 IN TXT   "no address here"
api.example.test. 300 IN A     192.0.2.11
blog.example.test. 300 IN CNAME hosting.example.net
blog.example.test. 300 IN MX    10 mail.example.net.
shop.example.test. 300 IN CNAME shops.example.net.
@                 300 IN NS    ns1.example.net
```

```sh
node --experimental-strip-types src/index.ts example.zone
```

```text
kobek [note] record #1: *.example.test.   300 IN A     192.0.2.10 (www.example.test. exists without A, so the wildcard will not answer for it)
kobek [pass] record #2: www.example.test. 300 IN TXT   "no address here"
kobek [pass] record #3: api.example.test. 300 IN A     192.0.2.11
kobek [note] record #4: blog.example.test. 300 IN CNAME hosting.example.net (CNAME shares its name with other records)
kobek [pass] record #5: blog.example.test. 300 IN MX    10 mail.example.net.
kobek [pass] record #6: shop.example.test. 300 IN CNAME shops.example.net.
kobek [repair] record #7: @                 300 IN NS    ns1.example.net (target has no trailing dot)
```

The line is cut to 70 characters, and the reason for a `note` or `repair` follows in parentheses. The exit code is 1.

## What it catches

- `note`, wildcard shadowing: for `*.example.test. A`, any other name in the zone below `example.test.` that has records but no `A` record. The wildcard will not answer for that name. In the example this is `www`.
- `note`, CNAME clash: a CNAME whose name also holds any other record type (other than RRSIG). The CNAME record is the one reported; the record it clashes with stays `pass`.
- `repair`, absolute names: the target of a `CNAME`, `NS`, `MX` or `PTR` that looks like a hostname with dots but has no trailing dot. Resolvers may append the zone's origin to it. `--write` adds the dot. A single-label target such as `target` is left alone because it is probably meant to be relative.
- `pass`: everything else.

If a record triggers both a note and a repair, the note wins and the line is not rewritten.

## Flags

| Option | Effect |
|---|---|
| `--fail-fast` | stop at the first finding |
| `--silent` | suppress output; rely on the exit code |
| `-` | read from stdin |
| `--limit N` | inspect at most N records |
| `--write` | write the repaired lines to FILE.fixed |

`--limit` takes a positive integer. Unknown `--` flags exit with 2.

### Stopping at the first finding

```sh
node --experimental-strip-types src/index.ts --fail-fast example.zone
```

```text
kobek [note] record #1: *.example.test.   300 IN A     192.0.2.10 (www.example.test. exists without A, so the wildcard will not answer for it)
```

### Writing repairs

```sh
node --experimental-strip-types src/index.ts --write --silent example.zone
cat example.zone.fixed
```

```text
*.example.test.   300 IN A     192.0.2.10
www.example.test. 300 IN TXT   "no address here"
api.example.test. 300 IN A     192.0.2.11
blog.example.test. 300 IN CNAME hosting.example.net
blog.example.test. 300 IN MX    10 mail.example.net.
shop.example.test. 300 IN CNAME shops.example.net.
@                 300 IN NS    ns1.example.net.
```

The `.fixed` file holds one trimmed record per line. Directives and comments are dropped, `note` lines are copied unchanged, and the original is never modified.

## Reading from stdin

```sh
cat pipe.zone | node --experimental-strip-types src/index.ts -
```

```text
kobek [repair] record #1: m.test. MX 10 mail.test (target has no trailing dot)
```

A zone with nothing to report:

```text
kobek [pass] record #1: a.test. A 192.0.2.1
```

## Using it from code

`parseRecord(line, previousName)` parses one line and returns `{ name, type, value, line }` or `null` for blanks and directives. `analyze(text, limit, failFast)` returns one entry per record with `record`, `status`, `text`, `why` and `fixed`. `run(argv)` returns the exit code and does not exit the process.

## In CI

A zone repository can check every file on each change and fail on the first one with findings:

```sh
for z in zones/*.zone; do
  node --experimental-strip-types src/index.ts --silent "$z" || { echo "kobek: $z has findings" >&2; exit 1; }
done
```

Drop `--silent` to see which records tripped the check. The exit code is the same either way.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | every record is `pass`, or the input held no records |
| 1 | at least one record is `note` or `repair` |
| 2 | unreadable input, unknown flag, a bad `--limit` value, or a missing or extra file name |

`--write` does not change the code, so a run that produced a `.fixed` file still exits 1. With `--limit N`, only the first N records count towards the exit code.

## Troubleshooting

An unreadable file is reported on standard error with exit code 2:

```text
kobek: cannot read input: ENOENT: no such file or directory, open 'gone.zone'
```

If the wildcard check seems to miss a name, make sure both the wildcard and the other record are written as fully qualified names. Relative names such as `www` are compared as text and will not match `www.example.test.`.

## Names and ordering

Wildcard shadowing looks at the whole file, not only at records before the wildcard, so the order of lines does not change a verdict. A name counts as shadowing only when it has at least one record and none of them has the wildcard's type; a name that has its own `A` record next to the wildcard's `A` is fine.

## Known gaps

Only the common record layout is handled. Multi-line records in parentheses are read line by line, `$INCLUDE` is ignored, and no DNS queries are made; the check is about what the file says, not what a resolver currently returns.

## Questions

**Is the ordering deterministic?**
Findings follow the order of the file, so the same input gives the same output.

**How big can inputs be?**
The file is read whole before it is checked, so very large zones need that much memory.

**Does it change my file?**
No. `--write` creates a separate file and leaves the original alone.

## Tests

The file exports `selfTest()`:

```sh
node --experimental-strip-types src/index.ts --self-test
```

It prints `self-test ok` and exits 0.

## Helping out

Bug reports with a tiny reproducing record get fixed first.

## Choices made

Output is ordered and reproducible. Strict by default, with flags to loosen. Ambiguity is reported, never guessed.

## History

- v0.1.0: initial tagged release.
