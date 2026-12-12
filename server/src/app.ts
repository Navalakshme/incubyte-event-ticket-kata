import express, { type Request, type Response, type NextFunction } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError, type TicketStore, type User } from './store.ts';

type Store = { [K in keyof TicketStore]: TicketStore[K] extends (...args: infer A) => infer R ? (...args: A) => R | Promise<R> : never };

function sign(user: User, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12 })).toString('base64url');
  const data = `${header}.${payload}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}
async function verify(value: string | undefined, secret: string, store: Store): Promise<User> {
  if (!value?.startsWith('Bearer ')) throw new AppError('Authentication required', 401);
  const parts = value.slice(7).split('.');
  if (parts.length !== 3) throw new AppError('Invalid token', 401);
  const [header, payload, signature] = parts;
  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new AppError('Invalid token', 401);
  try {
    const h = JSON.parse(Buffer.from(header, 'base64url').toString());
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (h.alg !== 'HS256' || !Number.isSafeInteger(p.sub) || p.exp <= Date.now() / 1000) throw new Error('invalid');
    const user = await store.getUser(p.sub);
    if (!user) throw new Error('missing');
    return user;
  } catch { throw new AppError('Invalid token', 401); }
}
function id(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new AppError('Invalid ID');
  return parsed;
}

export function createApp(store: Store, secret: string) {
  if (secret.length < 32) throw new Error('JWT_SECRET must have at least 32 characters');
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowed = (process.env.FRONTEND_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173').split(',');
    if (origin && allowed.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  const auth = (req: Request) => verify(req.headers.authorization, secret, store);
  const admin = async (req: Request) => {
    const user = await auth(req);
    if (user.role !== 'admin') throw new AppError('Admin access required', 403);
    return user;
  };
  app.post('/api/auth/register', async (req, res) => {
    const user = await store.register(req.body?.email, req.body?.password);
    res.status(201).json({ user, token: sign(user, secret) });
  });
  app.post('/api/auth/login', async (req, res) => {
    const user = await store.login(req.body?.email, req.body?.password);
    res.json({ user, token: sign(user, secret) });
  });
  app.get('/api/events', async (req, res) => { await auth(req); res.json(await store.searchEvents()); });
  app.get('/api/events/search', async (req, res) => {
    await auth(req);
    const q = req.query;
    const string = (key: string) => typeof q[key] === 'string' ? q[key] as string : undefined;
    const price = (key: string) => string(key) === undefined ? undefined : Number(string(key));
    res.json(await store.searchEvents({ name: string('name'), venue: string('venue'), category: string('category'), from: string('from'), to: string('to'), minPrice: price('minPrice'), maxPrice: price('maxPrice') }));
  });
  app.post('/api/events', async (req, res) => { await admin(req); res.status(201).json(await store.createEvent(req.body || {})); });
  app.put('/api/events/:id', async (req, res) => { await admin(req); res.json(await store.updateEvent(id(req.params.id as string), req.body || {})); });
  app.delete('/api/events/:id', async (req, res) => { await admin(req); await store.deleteEvent(id(req.params.id as string)); res.status(204).end(); });
  app.post('/api/events/:id/add-seats', async (req, res) => { await admin(req); res.json(await store.addSeats(id(req.params.id as string), req.body?.seats)); });
  app.post('/api/events/:id/book', async (req, res) => { const user = await auth(req); res.status(201).json(await store.book(user.id, id(req.params.id as string), req.body?.tickets)); });
  app.get('/api/bookings/me', async (req, res) => { const user = await auth(req); res.json(await store.getBookings(user.id)); });
  app.post('/api/bookings/:id/cancel', async (req, res) => { const user = await auth(req); res.json(await store.cancel(user.id, id(req.params.id as string))); });
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) { res.status(error.status).json({ error: error.message }); return; }
    if (error instanceof SyntaxError && 'body' in error) { res.status(400).json({ error: 'Invalid JSON' }); return; }
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
