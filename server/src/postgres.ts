import pg, { type PoolClient } from 'pg';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { AppError, type Booking, type Event, type EventInput, type User } from './store.ts';

const { Pool } = pg;
type Search = { name?: string; venue?: string; category?: string; from?: string; to?: string; minPrice?: number; maxPrice?: number };
type Row = Record<string, unknown>;
const text = (value: unknown, label: string) => {
  if (typeof value !== 'string' || !value.trim()) throw new AppError(`${label} is required`);
  return value.trim();
};
const whole = (value: unknown, label: string, min = 0) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw new AppError(`${label} must be a whole number of at least ${min}`);
  return value;
};
const date = (value: unknown) => {
  const v = text(value, 'Date');
  if (Number.isNaN(Date.parse(v)) || !/^\d{4}-\d\d-\d\dT/.test(v)) throw new AppError('Date must be an ISO date and time');
  return new Date(v).toISOString();
};
const eventFrom = (r: Row): Event => ({ id: Number(r.id), code: String(r.code), name: String(r.name), venue: String(r.venue), category: String(r.category), startsAt: new Date(r.starts_at as string).toISOString(), priceCents: Number(r.price_cents), seatsAvailable: Number(r.seats_available) });
const bookingFrom = (r: Row): Booking => ({ id: Number(r.id), userId: Number(r.user_id), eventId: Number(r.event_id), tickets: Number(r.tickets), totalCents: Number(r.total_cents), bookedAt: new Date(r.booked_at as string).toISOString(), status: r.status as Booking['status'], eventName: String(r.event_name), startsAt: new Date(r.starts_at as string).toISOString() });
const bookingSql = 'SELECT b.*,e.name AS event_name,e.starts_at FROM bookings b JOIN events e ON e.id=b.event_id';
const passwordHash = (password: string) => {
  if (typeof password !== 'string' || password.length < 8) throw new AppError('Password must have at least 8 characters');
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
};

export class PostgresStore {
  private pool: InstanceType<typeof Pool>;
  constructor(connectionString: string) {
    const isSupabasePooler = new URL(connectionString).hostname.endsWith('.pooler.supabase.com');
    const ssl = isSupabasePooler
      ? { ca: readFileSync(new URL('../certs/prod-ca-2021.crt', import.meta.url), 'utf8'), rejectUnauthorized: true }
      : undefined;
    this.pool = new Pool({ connectionString, ssl, max: 5, idleTimeoutMillis: 30000 });
  }
  async init() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','admin')));
      CREATE TABLE IF NOT EXISTS events (id BIGSERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, venue TEXT NOT NULL, category TEXT NOT NULL, starts_at TIMESTAMPTZ NOT NULL, price_cents BIGINT NOT NULL CHECK(price_cents >= 0), seats_available INTEGER NOT NULL CHECK(seats_available >= 0), deleted BOOLEAN NOT NULL DEFAULT FALSE);
      CREATE TABLE IF NOT EXISTS bookings (id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), event_id BIGINT NOT NULL REFERENCES events(id), tickets INTEGER NOT NULL CHECK(tickets > 0), total_cents BIGINT NOT NULL, booked_at TIMESTAMPTZ NOT NULL, status TEXT NOT NULL CHECK(status IN ('confirmed','cancelled')));
      CREATE INDEX IF NOT EXISTS events_start_idx ON events(starts_at);
      CREATE INDEX IF NOT EXISTS bookings_user_idx ON bookings(user_id);`);
  }
  async close() { await this.pool.end(); }
  async ensureAdmin(emailValue: string, password: string): Promise<void> {
    const email = text(emailValue, 'Email').toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new AppError('Invalid email');
    await this.pool.query(`INSERT INTO users(email,password_hash,role) VALUES($1,$2,'admin')
      ON CONFLICT(email) DO UPDATE SET password_hash=EXCLUDED.password_hash,role='admin'`, [email, passwordHash(password)]);
  }
  async register(emailValue: string, password: string, role: User['role'] = 'user'): Promise<User> {
    const email = text(emailValue, 'Email').toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new AppError('Invalid email');
    const hash = passwordHash(password);
    try {
      const { rows } = await this.pool.query('INSERT INTO users(email,password_hash,role) VALUES($1,$2,$3) RETURNING id,email,role', [email, hash, role]);
      return { id: Number(rows[0].id), email, role };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new AppError('Email already registered', 409);
      throw error;
    }
  }
  async login(email: string, password: string): Promise<User> {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE email=$1', [String(email).toLowerCase()]);
    const row = rows[0];
    if (!row || typeof password !== 'string') throw new AppError('Invalid email or password', 401);
    const [salt, digest] = String(row.password_hash).split(':');
    const actual = scryptSync(password, salt, 64);
    if (!timingSafeEqual(actual, Buffer.from(digest, 'hex'))) throw new AppError('Invalid email or password', 401);
    return { id: Number(row.id), email: row.email, role: row.role };
  }
  async getUser(id: number): Promise<User | undefined> {
    const { rows } = await this.pool.query('SELECT id,email,role FROM users WHERE id=$1', [id]);
    return rows[0] && { id: Number(rows[0].id), email: rows[0].email, role: rows[0].role };
  }
  private validate(input: EventInput): EventInput {
    return { code: text(input.code, 'Event code'), name: text(input.name, 'Name'), venue: text(input.venue, 'Venue'), category: text(input.category, 'Category'), startsAt: date(input.startsAt), priceCents: whole(input.priceCents, 'Price'), seatsAvailable: whole(input.seatsAvailable, 'Seats') };
  }
  async createEvent(input: EventInput): Promise<Event> {
    const v = this.validate(input);
    try {
      const { rows } = await this.pool.query('INSERT INTO events(code,name,venue,category,starts_at,price_cents,seats_available) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *', [v.code, v.name, v.venue, v.category, v.startsAt, v.priceCents, v.seatsAvailable]);
      return eventFrom(rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new AppError('Event code already exists', 409);
      throw error;
    }
  }
  async getEvent(id: number): Promise<Event | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM events WHERE id=$1 AND NOT deleted', [id]);
    return rows[0] && eventFrom(rows[0]);
  }
  async updateEvent(id: number, patch: Partial<EventInput>): Promise<Event> {
    const previous = await this.getEvent(id);
    if (!previous) throw new AppError('Event not found', 404);
    const v = this.validate({ ...previous, ...patch });
    try {
      const { rows } = await this.pool.query('UPDATE events SET code=$1,name=$2,venue=$3,category=$4,starts_at=$5,price_cents=$6,seats_available=$7 WHERE id=$8 AND NOT deleted RETURNING *', [v.code, v.name, v.venue, v.category, v.startsAt, v.priceCents, v.seatsAvailable, id]);
      if (!rows[0]) throw new AppError('Event not found', 404);
      return eventFrom(rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new AppError('Event code already exists', 409);
      throw error;
    }
  }
  async deleteEvent(id: number): Promise<void> {
    const result = await this.pool.query('UPDATE events SET deleted=TRUE WHERE id=$1 AND NOT deleted', [id]);
    if (!result.rowCount) throw new AppError('Event not found', 404);
  }
  async addSeats(id: number, seats: number): Promise<Event> {
    whole(seats, 'Seats', 1);
    const { rows } = await this.pool.query('UPDATE events SET seats_available=seats_available+$1 WHERE id=$2 AND NOT deleted RETURNING *', [seats, id]);
    if (!rows[0]) throw new AppError('Event not found', 404);
    return eventFrom(rows[0]);
  }
  async searchEvents(filters: Search = {}): Promise<Event[]> {
    const clauses = ['NOT deleted', 'starts_at > NOW()'];
    const args: (string | number)[] = [];
    for (const key of ['name', 'venue', 'category'] as const) {
      if (filters[key]) { args.push(`%${filters[key]}%`); clauses.push(`${key} ILIKE $${args.length}`); }
    }
    if (filters.from) { args.push(date(filters.from)); clauses.push(`starts_at >= $${args.length}`); }
    if (filters.to) { args.push(date(filters.to)); clauses.push(`starts_at <= $${args.length}`); }
    if (filters.minPrice !== undefined) { args.push(whole(filters.minPrice, 'Minimum price')); clauses.push(`price_cents >= $${args.length}`); }
    if (filters.maxPrice !== undefined) { args.push(whole(filters.maxPrice, 'Maximum price')); clauses.push(`price_cents <= $${args.length}`); }
    const { rows } = await this.pool.query(`SELECT * FROM events WHERE ${clauses.join(' AND ')} ORDER BY starts_at,id`, args);
    return rows.map(eventFrom);
  }
  async book(userId: number, eventId: number, tickets: number): Promise<Booking> {
    whole(tickets, 'Tickets', 1);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM events WHERE id=$1 AND NOT deleted FOR UPDATE', [eventId]);
      if (!rows[0]) throw new AppError('Event not found', 404);
      const event = eventFrom(rows[0]);
      if (event.startsAt <= new Date().toISOString()) throw new AppError('Event already started');
      if (tickets > event.seatsAvailable) throw new AppError('Not enough seats available');
      await client.query('UPDATE events SET seats_available=seats_available-$1 WHERE id=$2', [tickets, eventId]);
      const bookedAt = new Date().toISOString();
      const inserted = await client.query('INSERT INTO bookings(user_id,event_id,tickets,total_cents,booked_at,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [userId, eventId, tickets, tickets * event.priceCents, bookedAt, 'confirmed']);
      const booking = await this.getBooking(Number(inserted.rows[0].id), client);
      await client.query('COMMIT');
      return booking!;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  private async getBooking(id: number, client: PoolClient): Promise<Booking | undefined> {
    const { rows } = await client.query(`${bookingSql} WHERE b.id=$1`, [id]);
    return rows[0] && bookingFrom(rows[0]);
  }
  async getBookings(userId: number): Promise<Booking[]> {
    const { rows } = await this.pool.query(`${bookingSql} WHERE b.user_id=$1 ORDER BY b.booked_at DESC,b.id DESC`, [userId]);
    return rows.map(bookingFrom);
  }
  async cancel(userId: number, bookingId: number): Promise<Booking> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query('SELECT * FROM bookings WHERE id=$1 FOR UPDATE', [bookingId]);
      const row = locked.rows[0];
      if (!row || Number(row.user_id) !== userId) throw new AppError('Booking not found for owner', 404);
      if (row.status === 'cancelled') throw new AppError('Booking already cancelled');
      const eventRows = await client.query('SELECT * FROM events WHERE id=$1 FOR UPDATE', [row.event_id]);
      const event = eventFrom(eventRows.rows[0]);
      if (event.startsAt <= new Date().toISOString()) throw new AppError('Event already started');
      await client.query("UPDATE bookings SET status='cancelled' WHERE id=$1", [bookingId]);
      await client.query('UPDATE events SET seats_available=seats_available+$1 WHERE id=$2', [row.tickets, row.event_id]);
      const booking = await this.getBooking(bookingId, client);
      await client.query('COMMIT');
      return booking!;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
}
