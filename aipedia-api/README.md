# aipedia-api

Go (Gin) + SQLite API for AIPedia.

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness and database ping |
| GET | `/api/categories` | Root categories, or children via `?parent=ai` |
| GET | `/api/categories/*path` | Category by path (`ai`, `ai/tools`) |
| GET | `/api/categories/*path/children` | Child categories |
| GET | `/api/categories/*path/entries` | Leaf entries (`?q=` optional) |
| GET | `/api/entries?q=` | Global entry search |

## Run (local)

```bash
cp .env.example .env
go mod tidy
go run ./cmd/import-bookmarks
go run ./cmd/server
```

`DATABASE_URL` is a SQLite file path (default `./data/aipedia.db`). The API creates the parent directory if needed.

`BOOKMARKS_DIR` defaults to `../bookmarks` (sibling clone). Re-run import after bookmark edits.

Default listen: `:8091` (set `ADDR` in `.env` if that port is taken locally).

## Cloudflare Worker

Live API: https://aipedia-api.xaigrok.ir/

The production API runs as a Cloudflare Worker with KV storage under [`cloudflare/`](cloudflare/). GitHub Workers Builds deploys it on pushes to `main`.
