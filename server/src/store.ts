import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export type EventInput = { code: string; name: string; venue: string; category: string; startsAt: string; priceCents: number; seatsAvailable: number };
export type Event = EventInput & { id: number };
export type User = { id: number; email: string; role: 'admin' | 'user' };
export type Booking = { id: number; userId: number; eventId: number; tickets: number; totalCents: number; bookedAt: string; status: 'confirmed' | 'cancelled'; eventName: string; startsAt: string };
type Search = { name?: string; venue?: string; category?: string; from?: string; to?: string; minPrice?: number; maxPrice?: number };

function required(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new AppError(`${label} is required`);
  return value.trim();
}
function whole(value: unknown, label: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw new AppError(`${label} must be a whole number of at least ${min}`);
  return value;
}
function date(value: unknown): string {
  const v = required(value, 'Date');
  if (Number.isNaN(Date.parse(v)) || !/^\d{4}-\d\d-\d\dT/.test(v)) throw new AppError('Date must be an ISO date and time');
  return new Date(v).toISOString();
}
function eventFrom(row: Record<string, unknown>): Event {
  return { id: Number(row.id), code: String(row.code), name: String(row.name), venue: String(row.venue), category: String(row.category), startsAt: String(row.starts_at), priceCents: Number(row.price_cents), seatsAvailable: Number(row.seats_available) };
}
function bookingFrom(row: Record<string, unknown>): Booking {
  return { id: Number(row.id), userId: Number(row.user_id), eventId: Number(row.event_id), tickets: Number(row.tickets), totalCents: Number(row.total_cents), bookedAt: String(row.booked_at), status: row.status as Booking['status'], eventName: String(row.event_name), startsAt: String(row.starts_at) };
}

export class TicketStore {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','admin')));
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, venue TEXT NOT NULL, category TEXT NOT NULL, starts_at TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK(price_cents >= 0), seats_available INTEGER NOT NULL CHECK(seats_available >= 0), deleted INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS bookings (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), event_id INTEGER NOT NULL REFERENCES events(id), tickets INTEGER NOT NULL, total_cents INTEGER NOT NULL, booked_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('confirmed','cancelled')));
      CREATE INDEX IF NOT EXISTS events_start_idx ON events(starts_at);
      CREATE INDEX IF NOT EXISTS bookings_user_idx ON bookings(user_id);`);
  }
  register(emailValue: string, password: string, role: User['role'] = 'user'): User {
    const email = required(emailValue, 'Email').toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new AppError('Invalid email');
    if (typeof password !== 'string' || password.length < 8) throw new AppError('Password must have at least 8 characters');
    const salt = randomBytes(16).toString('hex');
    const hash = `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
    try {
      const result = this.db.prepare('INSERT INTO users(email,password_hash,role) VALUES(?,?,?)').run(email, hash, role);
      return { id: Number(result.lastInsertRowid), email, role };
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new AppError('Email already registered', 409);
      throw error;
    }
  }
  login(email: string, password: string): User {
    const row = this.db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).toLowerCase()) as Record<string, unknown> | undefined;
    if (!row || typeof password !== 'string') throw new AppError('Invalid email or password', 401);
    const [salt, digest] = String(row.password_hash).split(':');
    const actual = scryptSync(password, salt, 64);
    if (!timingSafeEqual(actual, Buffer.from(digest, 'hex'))) throw new AppError('Invalid email or password', 401);
    return { id: Number(row.id), email: String(row.email), role: row.role as User['role'] };
  }
  getUser(id: number): User | undefined {
    const row = this.db.prepare('SELECT id,email,role FROM users WHERE id=?').get(id) as User | undefined;
    return row;
  }
  private validate(input: EventInput): EventInput {
    return { code: required(input.code, 'Event code'), name: required(input.name, 'Name'), venue: required(input.venue, 'Venue'), category: required(input.category, 'Category'), startsAt: date(input.startsAt), priceCents: whole(input.priceCents, 'Price'), seatsAvailable: whole(input.seatsAvailable, 'Seats') };
  }
  createEvent(input: EventInput): Event {
    const v = this.validate(input);
    try {
      const result = this.db.prepare('INSERT INTO events(code,name,venue,category,starts_at,price_cents,seats_available) VALUES(?,?,?,?,?,?,?)').run(v.code, v.name, v.venue, v.category, v.startsAt, v.priceCents, v.seatsAvailable);
      return { id: Number(result.lastInsertRowid), ...v };
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new AppError('Event code already exists', 409);
      throw error;
    }
  }
  getEvent(id: number): Event | undefined {
    const row = this.db.prepare('SELECT * FROM events WHERE id=? AND deleted=0').get(id) as Record<string, unknown> | undefined;
    return row && eventFrom(row);
  }
  updateEvent(id: number, patch: Partial<EventInput>): Event {
    const previous = this.getEvent(id);
    if (!previous) throw new AppError('Event not found', 404);
    const v = this.validate({ ...previous, ...patch });
    try {
      this.db.prepare('UPDATE events SET code=?,name=?,venue=?,category=?,starts_at=?,price_cents=?,seats_available=? WHERE id=?').run(v.code, v.name, v.venue, v.category, v.startsAt, v.priceCents, v.seatsAvailable, id);
      return { id, ...v };
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new AppError('Event code already exists', 409);
      throw error;
    }
  }
  deleteEvent(id: number): void {
    if (!this.getEvent(id)) throw new AppError('Event not found', 404);
    this.db.prepare('UPDATE events SET deleted=1 WHERE id=?').run(id);
  }
  addSeats(id: number, seats: number): Event {
    whole(seats, 'Seats', 1);
    const result = this.db.prepare('UPDATE events SET seats_available=seats_available+? WHERE id=? AND deleted=0').run(seats, id);
    if (!result.changes) throw new AppError('Event not found', 404);
    return this.getEvent(id)!;
  }
  searchEvents(filters: Search = {}): Event[] {
    const clauses = ['deleted=0', 'starts_at > ?'];
    const args: (string | number)[] = [new Date().toISOString()];
    for (const key of ['name', 'venue', 'category'] as const) {
      if (filters[key]) { clauses.push(`${key} LIKE ?`); args.push(`%${filters[key]}%`); }
    }
    if (filters.from) { clauses.push('starts_at >= ?'); args.push(date(filters.from)); }
    if (filters.to) { clauses.push('starts_at <= ?'); args.push(date(filters.to)); }
    if (filters.minPrice !== undefined) { clauses.push('price_cents >= ?'); args.push(whole(filters.minPrice, 'Minimum price')); }
    if (filters.maxPrice !== undefined) { clauses.push('price_cents <= ?'); args.push(whole(filters.maxPrice, 'Maximum price')); }
    return (this.db.prepare(`SELECT * FROM events WHERE ${clauses.join(' AND ')} ORDER BY starts_at,id`).all(...args) as Record<string, unknown>[]).map(eventFrom);
  }
  book(userId: number, eventId: number, tickets: number): Booking {
    whole(tickets, 'Tickets', 1);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const event = this.getEvent(eventId);
      if (!event) throw new AppError('Event not found', 404);
      if (event.startsAt <= new Date().toISOString()) throw new AppError('Event already started');
      if (tickets > event.seatsAvailable) throw new AppError('Not enough seats available');
      this.db.prepare('UPDATE events SET seats_available=seats_available-? WHERE id=?').run(tickets, eventId);
      const result = this.db.prepare('INSERT INTO bookings(user_id,event_id,tickets,total_cents,booked_at,status) VALUES(?,?,?,?,?,?)').run(userId, eventId, tickets, tickets * event.priceCents, new Date().toISOString(), 'confirmed');
      const booking = this.getBooking(Number(result.lastInsertRowid))!;
      this.db.exec('COMMIT');
      return booking;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private getBooking(id: number): Booking | undefined {
    const row = this.db.prepare(`SELECT b.*,e.name AS event_name,e.starts_at FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.id=?`).get(id) as Record<string, unknown> | undefined;
    return row && bookingFrom(row);
  }
  getBookings(userId: number): Booking[] {
    return (this.db.prepare(`SELECT b.*,e.name AS event_name,e.starts_at FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.user_id=? ORDER BY b.booked_at DESC,b.id DESC`).all(userId) as Record<string, unknown>[]).map(bookingFrom);
  }
  cancel(userId: number, bookingId: number): Booking {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const booking = this.getBooking(bookingId);
      if (!booking || booking.userId !== userId) throw new AppError('Booking not found for owner', 404);
      if (booking.status === 'cancelled') throw new AppError('Booking already cancelled');
      if (booking.startsAt <= new Date().toISOString()) throw new AppError('Event already started');
      this.db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(bookingId);
      this.db.prepare('UPDATE events SET seats_available=seats_available+? WHERE id=?').run(booking.tickets, booking.eventId);
      this.db.exec('COMMIT');
      return { ...booking, status: 'cancelled' };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
