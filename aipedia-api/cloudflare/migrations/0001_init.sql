CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

INSERT INTO schema_meta (key, value)
VALUES ('app', 'aipedia-api')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS categories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    path        TEXT NOT NULL UNIQUE,
    slug        TEXT NOT NULL,
    title       TEXT NOT NULL,
    parent_id   INTEGER REFERENCES categories (id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('folder', 'leaf')),
    source_path TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories (parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_kind ON categories (kind);

CREATE TABLE IF NOT EXISTS entries (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id  INTEGER NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    name_url     TEXT,
    logo_url     TEXT,
    owner_name   TEXT,
    owner_url    TEXT,
    website_url  TEXT,
    description  TEXT,
    origin       TEXT,
    free_plan    TEXT,
    paid_plan    TEXT,
    links        TEXT,
    attrs        TEXT NOT NULL DEFAULT '{}',
    source_row   INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (category_id, name)
);

CREATE INDEX IF NOT EXISTS idx_entries_category_id ON entries (category_id);
CREATE INDEX IF NOT EXISTS idx_entries_name ON entries (name);

INSERT INTO schema_meta (key, value)
VALUES ('bookmarks_schema', '002')
ON CONFLICT (key) DO UPDATE SET value = excluded.value;

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin')),
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);

INSERT INTO users (username, password_hash, role)
SELECT 'armin', '$2a$10$A5YA5wI3D3DQWG0ZPLa7eOO42sQnlzgBYygP4SlbEuiyvVG1sShca', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = 'armin' COLLATE NOCASE);

INSERT INTO schema_meta (key, value)
VALUES ('users_schema', '003')
ON CONFLICT (key) DO UPDATE SET value = excluded.value;
