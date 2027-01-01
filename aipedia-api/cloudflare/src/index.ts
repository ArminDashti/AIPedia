import { Hono } from 'hono'
import { cors } from 'hono/cors'
import bcrypt from 'bcryptjs'

type Env = {
  DATA: KVNamespace
  UPLOADS: KVNamespace
  CORS_ORIGINS?: string
}

type Vars = { userId: number; username: string; sessionToken: string }

type Category = {
  id: number
  path: string
  slug: string
  title: string
  parent_id: number | null
  kind: string
  source_path: string | null
  created_at: string
  updated_at: string
}

type Entry = {
  id: number
  category_id: number
  name: string
  name_url: string | null
  logo_url: string | null
  owner_name: string | null
  owner_url: string | null
  website_url: string | null
  description: string | null
  origin: string | null
  free_plan: string | null
  paid_plan: string | null
  links: string | null
  attrs: string
  source_row: number
  created_at: string
  updated_at: string
}

type User = {
  id: number
  username: string
  password_hash: string
  role: string
  created_at: string
  updated_at: string
}

type Session = {
  token: string
  user_id: number
  expires_at: string
  created_at: string
}

type State = {
  categories: Category[]
  entries: Entry[]
  users: User[]
  sessions: Session[]
  nextCategoryId: number
  nextEntryId: number
  nextUserId: number
}

const STATE_KEY = 'state'

const app = new Hono<{ Bindings: Env; Variables: Vars }>()

app.use('*', async (c, next) => {
  const origins = (c.env.CORS_ORIGINS || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const handler = cors({
    origin: (origin) => {
      if (origins.includes('*') || !origin) return '*'
      if (origins.includes(origin)) return origin
      return origins[0] || '*'
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Origin', 'Content-Type', 'Accept', 'Authorization'],
    exposeHeaders: ['Content-Length'],
  })
  return handler(c, next)
})

function emptyState(): State {
  return { categories: [], entries: [], users: [], sessions: [], nextCategoryId: 1, nextEntryId: 1, nextUserId: 1 }
}

let writeQueue: Promise<unknown> = Promise.resolve()

async function loadState(env: Env): Promise<State> {
  const raw = await env.DATA.get(STATE_KEY)
  if (!raw) return emptyState()
  const s = JSON.parse(raw) as State
  if (!Array.isArray(s.categories)) s.categories = []
  if (!Array.isArray(s.entries)) s.entries = []
  if (!Array.isArray(s.users)) s.users = []
  if (!Array.isArray(s.sessions)) s.sessions = []
  s.nextCategoryId = s.nextCategoryId || Math.max(0, ...s.categories.map((x) => x.id)) + 1
  s.nextEntryId = s.nextEntryId || Math.max(0, ...s.entries.map((x) => x.id)) + 1
  s.nextUserId = s.nextUserId || Math.max(0, ...s.users.map((x) => x.id)) + 1
  return s
}

function mutateState<T>(env: Env, fn: (state: State) => T | Promise<T>): Promise<T> {
  const run = writeQueue.then(async () => {
    const state = await loadState(env)
    const result = await fn(state)
    await env.DATA.put(STATE_KEY, JSON.stringify(state))
    return result
  })
  writeQueue = run.catch(() => undefined)
  return run
}

function nowSql(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

function categoryDTO(state: State, cat: Category) {
  const parent = cat.parent_id ? state.categories.find((x) => x.id === cat.parent_id) : null
  return {
    id: cat.id,
    path: cat.path,
    slug: cat.slug,
    title: cat.title,
    kind: cat.kind,
    ...(cat.source_path ? { sourcePath: cat.source_path } : {}),
    ...(parent ? { parentPath: parent.path } : {}),
    childCount: state.categories.filter((x) => x.parent_id === cat.id).length,
    entryCount: state.entries.filter((x) => x.category_id === cat.id).length,
  }
}

function entryDTO(e: Entry) {
  const dto: Record<string, unknown> = { id: e.id, name: e.name }
  const fields: [string, string | null][] = [
    ['nameUrl', e.name_url],
    ['logoUrl', e.logo_url],
    ['ownerName', e.owner_name],
    ['ownerUrl', e.owner_url],
    ['websiteUrl', e.website_url],
    ['description', e.description],
    ['origin', e.origin],
    ['freePlan', e.free_plan],
    ['paidPlan', e.paid_plan],
    ['links', e.links],
  ]
  for (const [key, val] of fields) if (val !== null && val !== undefined) dto[key] = val
  if (e.attrs && e.attrs !== '{}' && e.attrs !== 'null') {
    try {
      dto.attrs = JSON.parse(e.attrs)
    } catch {
      /* ignore */
    }
  }
  return dto
}

function searchEntryDTO(state: State, e: Entry) {
  const cat = state.categories.find((x) => x.id === e.category_id)
  return {
    ...entryDTO(e),
    categoryId: e.category_id,
    categoryPath: cat?.path ?? '',
    categoryTitle: cat?.title ?? '',
  }
}

function nullIfBlank(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

function parseAttrs(raw: unknown): { ok: true; value: string } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, value: '{}' }
  try {
    const json = JSON.stringify(raw)
    return { ok: true, value: json === undefined ? '{}' : json }
  } catch {
    return { ok: false }
  }
}

function includesCI(hay: string | null | undefined, needle: string): boolean {
  return (hay || '').toLowerCase().includes(needle)
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

app.get('/health', async (c) => {
  try {
    await loadState(c.env)
    return c.json({ status: 'ok', service: 'aipedia-api', database: 'ok' })
  } catch {
    return c.json({ status: 'degraded', service: 'aipedia-api', database: 'unreachable' }, 503)
  }
})

app.get('/uploads/*', async (c) => {
  const key = c.req.path.replace(/^\/uploads\//, '')
  if (!key || key.includes('..')) return c.json({ error: 'not found' }, 404)
  const obj = await c.env.UPLOADS.getWithMetadata<{ contentType?: string }>(key, { type: 'arrayBuffer' })
  if (!obj.value) return c.json({ error: 'not found' }, 404)
  const headers = new Headers()
  headers.set('Content-Type', obj.metadata?.contentType || 'application/octet-stream')
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  headers.set('Access-Control-Allow-Origin', '*')
  return new Response(obj.value, { status: 200, headers })
})

app.get('/api/categories', async (c) => {
  const state = await loadState(c.env)
  const parentPath = (c.req.query('parent') || '').trim().replace(/^\/+|\/+$/g, '')
  let list: Category[]
  if (!parentPath) {
    list = state.categories.filter((x) => x.parent_id === null)
  } else {
    const parent = state.categories.find((x) => x.path === parentPath)
    list = parent ? state.categories.filter((x) => x.parent_id === parent.id) : []
  }
  list.sort((a, b) => a.path.localeCompare(b.path))
  return c.json({ categories: list.map((x) => categoryDTO(state, x)) })
})

app.get('/api/categories/*', async (c) => {
  let raw = c.req.path.replace(/^\/api\/categories\//, '').replace(/^\/+|\/+$/g, '')
  if (!raw) return c.json({ error: 'path required' }, 400)
  let mode: 'get' | 'children' | 'entries' = 'get'
  if (raw.endsWith('/children')) {
    mode = 'children'
    raw = raw.slice(0, -'/children'.length).replace(/^\/+|\/+$/g, '')
  } else if (raw.endsWith('/entries')) {
    mode = 'entries'
    raw = raw.slice(0, -'/entries'.length).replace(/^\/+|\/+$/g, '')
  }
  const state = await loadState(c.env)
  const cat = state.categories.find((x) => x.path === raw)

  if (mode === 'children') {
    const list = cat ? state.categories.filter((x) => x.parent_id === cat.id) : []
    list.sort((a, b) => a.path.localeCompare(b.path))
    return c.json({ categories: list.map((x) => categoryDTO(state, x)) })
  }

  if (mode === 'entries') {
    const q = (c.req.query('q') || '').trim().toLowerCase()
    const list = cat
      ? state.entries.filter((e) => e.category_id === cat.id && (!q || includesCI(e.name, q) || includesCI(e.description, q) || includesCI(e.owner_name, q)))
      : []
    list.sort((a, b) => a.name.localeCompare(b.name))
    return c.json({ entries: list.map(entryDTO) })
  }

  if (!cat) return c.json({ error: 'category not found' }, 404)
  return c.json(categoryDTO(state, cat))
})

app.get('/api/entries', async (c) => {
  const q = (c.req.query('q') || '').trim().toLowerCase()
  if (!q) return c.json({ error: 'q is required' }, 400)
  const state = await loadState(c.env)
  const list = state.entries
    .filter((e) => {
      const cat = state.categories.find((x) => x.id === e.category_id)
      return (
        includesCI(e.name, q) ||
        includesCI(e.description, q) ||
        includesCI(e.owner_name, q) ||
        includesCI(cat?.path, q) ||
        includesCI(cat?.title, q)
      )
    })
    .sort((a, b) => {
      const ca = state.categories.find((x) => x.id === a.category_id)?.path ?? ''
      const cb = state.categories.find((x) => x.id === b.category_id)?.path ?? ''
      return ca.localeCompare(cb) || a.name.localeCompare(b.name)
    })
    .slice(0, 100)
  return c.json({ entries: list.map((e) => searchEntryDTO(state, e)) })
})

app.post('/api/auth/login', async (c) => {
  let body: { username?: string; password?: string }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid body' }, 400)
  }
  const username = (body.username || '').trim()
  const password = body.password || ''
  if (!username || !password) return c.json({ error: 'username and password required' }, 400)
  const state = await loadState(c.env)
  const user = state.users.find((u) => u.username.toLowerCase() === username.toLowerCase())
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return c.json({ error: 'invalid credentials' }, 401)
  }
  const tokenBytes = new Uint8Array(32)
  crypto.getRandomValues(tokenBytes)
  const token = bytesToHex(tokenBytes)
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
  await mutateState(c.env, (s) => {
    s.sessions = s.sessions.filter((x) => x.expires_at > nowSql())
    s.sessions.push({ token, user_id: user.id, expires_at: expiresAt, created_at: nowSql() })
  })
  return c.json({ token, expiresAt, username })
})

app.post('/api/auth/logout', async (c) => {
  const header = c.req.header('Authorization') || ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (token) await mutateState(c.env, (s) => { s.sessions = s.sessions.filter((x) => x.token !== token) })
  return c.json({ ok: true })
})

const admin = new Hono<{ Bindings: Env; Variables: Vars }>()

admin.use('*', async (c, next) => {
  const header = c.req.header('Authorization') || ''
  if (!header.startsWith('Bearer ')) return c.json({ error: 'unauthorized' }, 401)
  const token = header.slice(7).trim()
  if (!token) return c.json({ error: 'unauthorized' }, 401)
  const state = await loadState(c.env)
  const session = state.sessions.find((x) => x.token === token && x.expires_at > nowSql())
  if (!session) return c.json({ error: 'unauthorized' }, 401)
  const user = state.users.find((u) => u.id === session.user_id)
  if (!user) return c.json({ error: 'unauthorized' }, 401)
  c.set('userId', user.id)
  c.set('username', user.username)
  c.set('sessionToken', token)
  await next()
})

admin.get('/me', (c) => c.json({ id: c.get('userId'), username: c.get('username') }))

admin.get('/categories', async (c) => {
  const state = await loadState(c.env)
  const list = [...state.categories].sort((a, b) => a.path.localeCompare(b.path))
  return c.json({ categories: list.map((x) => categoryDTO(state, x)) })
})

admin.get('/entries', async (c) => {
  const q = (c.req.query('q') || '').trim().toLowerCase()
  const state = await loadState(c.env)
  const list = state.entries
    .filter((e) => {
      if (!q) return true
      const cat = state.categories.find((x) => x.id === e.category_id)
      return (
        includesCI(e.name, q) ||
        includesCI(e.description, q) ||
        includesCI(e.owner_name, q) ||
        includesCI(cat?.path, q) ||
        includesCI(cat?.title, q)
      )
    })
    .sort((a, b) => {
      const ca = state.categories.find((x) => x.id === a.category_id)?.path ?? ''
      const cb = state.categories.find((x) => x.id === b.category_id)?.path ?? ''
      return ca.localeCompare(cb) || a.name.localeCompare(b.name)
    })
    .slice(0, 500)
  return c.json({ entries: list.map((e) => searchEntryDTO(state, e)) })
})

type EntryWrite = {
  categoryId?: number
  name?: string
  nameUrl?: string | null
  logoUrl?: string | null
  ownerName?: string | null
  ownerUrl?: string | null
  websiteUrl?: string | null
  description?: string | null
  origin?: string | null
  freePlan?: string | null
  paidPlan?: string | null
  links?: string | null
  attrs?: unknown
}

admin.post('/entries', async (c) => {
  let body: EntryWrite
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid body' }, 400)
  }
  const name = (body.name || '').trim()
  const categoryId = Number(body.categoryId)
  if (!name || !Number.isFinite(categoryId) || categoryId <= 0) {
    return c.json({ error: 'name and categoryId required' }, 400)
  }
  const attrs = parseAttrs(body.attrs)
  if (!attrs.ok) return c.json({ error: 'invalid attrs' }, 400)
  const result = await mutateState(c.env, (s) => {
    const cat = s.categories.find((x) => x.id === categoryId)
    if (!cat) return { error: 'create failed', detail: 'invalid categoryId' }
    if (s.entries.some((e) => e.category_id === categoryId && e.name === name)) {
      return { error: 'create failed', detail: 'UNIQUE constraint failed' }
    }
    const now = nowSql()
    const entry: Entry = {
      id: s.nextEntryId++,
      category_id: categoryId,
      name,
      name_url: nullIfBlank(body.nameUrl),
      logo_url: nullIfBlank(body.logoUrl),
      owner_name: nullIfBlank(body.ownerName),
      owner_url: nullIfBlank(body.ownerUrl),
      website_url: nullIfBlank(body.websiteUrl),
      description: nullIfBlank(body.description),
      origin: nullIfBlank(body.origin),
      free_plan: nullIfBlank(body.freePlan),
      paid_plan: nullIfBlank(body.paidPlan),
      links: nullIfBlank(body.links),
      attrs: attrs.value,
      source_row: 0,
      created_at: now,
      updated_at: now,
    }
    s.entries.push(entry)
    return { entry }
  })
  if ('error' in result && result.error) return c.json(result, 409)
  const entry = (result as { entry: Entry }).entry
  const state = await loadState(c.env)
  return c.json(searchEntryDTO(state, entry), 201)
})

admin.put('/entries/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isFinite(id) || id <= 0) return c.json({ error: 'invalid id' }, 400)
  let body: EntryWrite
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid body' }, 400)
  }
  const name = (body.name || '').trim()
  const categoryId = Number(body.categoryId)
  if (!name || !Number.isFinite(categoryId) || categoryId <= 0) {
    return c.json({ error: 'name and categoryId required' }, 400)
  }
  const attrs = parseAttrs(body.attrs)
  if (!attrs.ok) return c.json({ error: 'invalid attrs' }, 400)
  const result = await mutateState(c.env, (s) => {
    const cat = s.categories.find((x) => x.id === categoryId)
    if (!cat) return { error: 'update failed', detail: 'invalid categoryId' }
    const entry = s.entries.find((x) => x.id === id)
    if (!entry) return { notFound: true }
    if (s.entries.some((e) => e.id !== id && e.category_id === categoryId && e.name === name)) {
      return { error: 'update failed', detail: 'UNIQUE constraint failed' }
    }
    entry.category_id = categoryId
    entry.name = name
    entry.name_url = nullIfBlank(body.nameUrl)
    entry.logo_url = nullIfBlank(body.logoUrl)
    entry.owner_name = nullIfBlank(body.ownerName)
    entry.owner_url = nullIfBlank(body.ownerUrl)
    entry.website_url = nullIfBlank(body.websiteUrl)
    entry.description = nullIfBlank(body.description)
    entry.origin = nullIfBlank(body.origin)
    entry.free_plan = nullIfBlank(body.freePlan)
    entry.paid_plan = nullIfBlank(body.paidPlan)
    entry.links = nullIfBlank(body.links)
    entry.attrs = attrs.value
    entry.updated_at = nowSql()
    return { entry: { ...entry } }
  })
  if ('notFound' in result) return c.json({ error: 'entry not found' }, 404)
  if ('error' in result && result.error) return c.json(result, 409)
  const entry = (result as { entry: Entry }).entry
  const state = await loadState(c.env)
  return c.json(searchEntryDTO(state, entry))
})

admin.delete('/entries/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isFinite(id) || id <= 0) return c.json({ error: 'invalid id' }, 400)
  const removed = await mutateState(c.env, (s) => {
    const before = s.entries.length
    s.entries = s.entries.filter((x) => x.id !== id)
    return s.entries.length !== before
  })
  if (!removed) return c.json({ error: 'entry not found' }, 404)
  return c.json({ ok: true, id })
})

function sniffImageType(bytes: Uint8Array): { ext: string; mime: string } | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return { ext: '.png', mime: 'image/png' }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { ext: '.jpg', mime: 'image/jpeg' }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
    bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  )
    return { ext: '.gif', mime: 'image/gif' }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  )
    return { ext: '.webp', mime: 'image/webp' }
  return null
}

admin.post('/uploads/logo', async (c) => {
  let form: FormData
  try {
    form = await c.req.formData()
  } catch {
    return c.json({ error: 'file required' }, 400)
  }
  const file = form.get('file')
  if (!(file instanceof File)) return c.json({ error: 'file required' }, 400)
  if (file.size <= 0 || file.size > 2 * 1024 * 1024) {
    return c.json({ error: 'file must be 1 byte to 2 MiB' }, 400)
  }
  const buf = new Uint8Array(await file.arrayBuffer())
  const kind = sniffImageType(buf)
  if (!kind) return c.json({ error: 'only png, jpeg, webp, gif allowed' }, 400)
  const idBytes = new Uint8Array(16)
  crypto.getRandomValues(idBytes)
  const name = bytesToHex(idBytes) + kind.ext
  await c.env.UPLOADS.put(`logos/${name}`, buf, { metadata: { contentType: kind.mime } })
  const origin = new URL(c.req.url).origin
  return c.json({ logoUrl: `${origin}/uploads/logos/${name}` }, 201)
})

app.route('/api/admin', admin)

app.notFound((c) => c.json({ error: 'not found' }, 404))

app.onError((_err, c) => c.json({ error: 'internal error' }, 500))

export default app
