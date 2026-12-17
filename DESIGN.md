# kobek design notes

These design notes explain why kobek keeps its wildcard scan report sorted, small and free of runtime dependencies.

Covers wildcard scan for DNS records. Out of scope: everything else.

- Reproducible output, ordered findings.
- Offline, no packages beyond the standard library.
- SPF allows at most 10 DNS lookups during evaluation, so this case is handled explicitly.
