import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TicketStore } from '../src/store.ts';

const future = () => new Date(Date.now() + 86_400_000).toISOString();
function setup() {
  const db = new DatabaseSync(':memory:');
  const store = new TicketStore(db);
  const owner = store.register('owner@example.com', 'password-123');
  const other = store.register('other@example.com', 'password-123');
  const event = store.createEvent({ code: 'MUSIC-1', name: 'Music Night', venue: 'Hall', category: 'concert', startsAt: future(), priceCents: 1500, seatsAvailable: 5 });
  return { db, store, owner, other, event };
}

test('event codes stay unique on create and update', () => {
  const { store, event } = setup();
  assert.throws(() => store.createEvent({ code: 'MUSIC-1', name: 'Duplicate', venue: 'Hall', category: 'concert', startsAt: future(), priceCents: 100, seatsAvailable: 2 }), /code/i);
  const second = store.createEvent({ code: 'OTHER', name: 'Other', venue: 'Hall', category: 'sports', startsAt: future(), priceCents: 100, seatsAvailable: 2 });
  assert.throws(() => store.updateEvent(second.id, { code: event.code }), /code/i);
});

test('invalid ticket counts never change available seats', () => {
  const { store, owner, event } = setup();
  for (const tickets of [0, -1, 1.5, 6]) {
    assert.throws(() => store.book(owner.id, event.id, tickets), /ticket|seat/i);
    assert.equal(store.getEvent(event.id)?.seatsAvailable, 5);
  }
});

test('booking preserves price and cancellation restores seats exactly once', () => {
  const { store, owner, other, event } = setup();
  const booking = store.book(owner.id, event.id, 2);
  assert.equal(booking.totalCents, 3000);
  assert.equal(booking.status, 'confirmed');
  assert.equal(store.getEvent(event.id)?.seatsAvailable, 3);
  store.updateEvent(event.id, { priceCents: 2500 });
  assert.equal(store.getBookings(owner.id)[0].totalCents, 3000);
  assert.throws(() => store.cancel(other.id, booking.id), /owner|booking/i);
  store.cancel(owner.id, booking.id);
  assert.equal(store.getEvent(event.id)?.seatsAvailable, 5);
  assert.throws(() => store.cancel(owner.id, booking.id), /cancelled/i);
  assert.equal(store.getEvent(event.id)?.seatsAvailable, 5);
});

test('started events cannot be booked or cancelled', () => {
  const { store, owner, event } = setup();
  const booking = store.book(owner.id, event.id, 1);
  store.updateEvent(event.id, { startsAt: new Date(Date.now() - 1000).toISOString() });
  assert.throws(() => store.book(owner.id, event.id, 1), /started|past/i);
  assert.throws(() => store.cancel(owner.id, booking.id), /started|past/i);
});

test('search filters upcoming events by multiple fields and ranges', () => {
  const { store, event } = setup();
  assert.deepEqual(store.searchEvents({ name: 'music', category: 'concert', minPrice: 1500, maxPrice: 1500 }).map(e => e.id), [event.id]);
  assert.equal(store.searchEvents({ venue: 'elsewhere' }).length, 0);
});

test('a file database keeps events and bookings after reopening', () => {
  const directory = mkdtempSync(join(tmpdir(), 'encore-test-'));
  const path = join(directory, 'tickets.db');
  try {
    let db = new DatabaseSync(path);
    let store = new TicketStore(db);
    const user = store.register('persistent@example.com', 'password-123');
    const event = store.createEvent({ code: 'PERSIST', name: 'Persistent', venue: 'Hall', category: 'theatre', startsAt: future(), priceCents: 200, seatsAvailable: 4 });
    store.book(user.id, event.id, 1);
    db.close();
    db = new DatabaseSync(path);
    store = new TicketStore(db);
    assert.equal(store.getEvent(event.id)?.seatsAvailable, 3);
    assert.equal(store.getBookings(user.id)[0].eventName, 'Persistent');
    db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
