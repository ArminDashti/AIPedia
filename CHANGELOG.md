# Changelog

All notable changes to AIPedia are documented in this file.

## [1.0.1] - 2027-01-01

### Changed
- Moved production hosting from Irancell-T31 Docker to Cloudflare Workers.
- WebUI is served by the `aipedia` Worker on `https://aipedia.xaigrok.ir/`.
- API is served by the `aipedia-api` Worker on `https://aipedia-api.xaigrok.ir/`.
- Uploaded logo URLs now use the request origin.
- Removed the Irancell-T31 GitHub Actions deploy workflow, deploy scripts, and T3 compose file.
