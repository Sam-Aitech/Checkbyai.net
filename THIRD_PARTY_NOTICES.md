# Third-Party Notices & License Attribution

CheckByAI is distributed under the [MIT License](LICENSE). It uses third-party open-source packages and external CLI tools whose respective copyright notices and license terms apply to those components.

## External Pipeline Binaries (Installed at Setup Time)

The optional sponsor-register ETL pipeline (`npm run setup:binaries`) downloads prebuilt release binaries from their upstream projects into `./bin/` (gitignored):

- **qsv** (`dathere/qsv`) — Dual-licensed under **MIT OR Unlicense**. Copyright (c) Joel Natividad and qsv contributors. Source: https://github.com/dathere/qsv
- **csvdiff** (`aswinkarthik/csvdiff`) — Licensed under the **MIT License**. Copyright (c) Aswin Karthik. Source: https://github.com/aswinkarthik/csvdiff

## Node.js Dependencies

Direct and transitive Node.js dependencies are declared in [`package.json`](package.json) and pinned in [`package-lock.json`](package-lock.json). All shipped runtime packages use permissive open-source licenses (MIT, ISC, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD, BlueOak-1.0.0, CC0-1.0). Run `npx license-checker` or inspect `node_modules/*/LICENSE*` for full upstream license texts.

## Python Sidecar Dependencies

Direct and transitive Python dependencies for the optional FastAPI enrichment/ETL sidecar (`backend/`) are declared in [`pyproject.toml`](pyproject.toml) and pinned in [`uv.lock`](uv.lock), using permissive open-source licenses (MIT, BSD-3-Clause, Apache-2.0, PSF-2.0, MPL-2.0).
