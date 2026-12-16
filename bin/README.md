# Pipeline Binaries Directory (`bin/`)

Precompiled third-party binaries (`qsv` and `csvdiff`) are installed into this directory locally via:

```bash
npm run setup:binaries
```

Do not commit compiled binaries to Git. See [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) and [`scripts/setup-binaries.sh`](../scripts/setup-binaries.sh).
