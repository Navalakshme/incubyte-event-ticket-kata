import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/http.ts';
import { TicketStore } from '../src/store.ts';

test('HTTP auth, admin permissions, booking and cancellation flow', async () => {
  const db = new DatabaseSync(':memory:');
  const store = new TicketStore(db);
  store.register('admin@example.com', 'admin-pass-123', 'admin');
  const app = createApp(store, 'test-secret-long-enough-to-sign-tokens');
  const server = app.listen(0);
  try {
    const port = (server.address() as { port: number }).port;
    const request = async (path: string, method = 'GET', body?: unknown, token?: string) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, data: response.status === 204 ? null : await response.json() };
    };
    const registration = await request('/api/auth/register', 'POST', { email: 'user@example.com', password: 'password-123', role: 'admin' });
    assert.equal(registration.status, 201);
    assert.equal(registration.data.user.role, 'user');
    const userToken = registration.data.token;
    const adminToken = (await request('/api/auth/login', 'POST', { email: 'admin@example.com', password: 'admin-pass-123' })).data.token;
    assert.equal((await request('/api/events', 'POST', {}, userToken)).status, 403);
    assert.equal((await request('/api/bookings/me')).status, 401);
    const event = (await request('/api/events', 'POST', { code: 'SHOW', name: 'Stage Show', venue: 'Main Hall', category: 'theatre', startsAt: new Date(Date.now() + 86_400_000).toISOString(), priceCents: 1250, seatsAvailable: 3 }, adminToken));
    assert.equal(event.status, 201);
    assert.equal((await request('/api/events/search?venue=Main&minPrice=1000', 'GET', undefined, userToken)).data.length, 1);
    const booked = await request(`/api/events/${event.data.id}/book`, 'POST', { tickets: 2 }, userToken);
    assert.equal(booked.status, 201);
    assert.equal(booked.data.totalCents, 2500);
    assert.equal((await request(`/api/events/${event.data.id}/book`, 'POST', { tickets: 2 }, userToken)).status, 400);
    assert.equal((await request('/api/bookings/me', 'GET', undefined, userToken)).data.length, 1);
    assert.equal((await request(`/api/bookings/${booked.data.id}/cancel`, 'POST', {}, userToken)).data.status, 'cancelled');
    assert.equal((await request('/api/events', 'GET', undefined, userToken)).data[0].seatsAvailable, 3);
    assert.equal((await request(`/api/events/${event.data.id}/add-seats`, 'POST', { seats: 2 }, userToken)).status, 403);
    assert.equal((await request(`/api/events/${event.data.id}/add-seats`, 'POST', { seats: 2 }, adminToken)).data.seatsAvailable, 5);
    assert.equal((await request(`/api/events/${event.data.id}`, 'PUT', { name: 'Updated Stage Show' }, adminToken)).data.name, 'Updated Stage Show');
    assert.equal((await request(`/api/events/${event.data.id}`, 'DELETE', undefined, userToken)).status, 403);
    assert.equal((await request(`/api/events/${event.data.id}`, 'DELETE', undefined, adminToken)).status, 204);
    assert.equal((await request('/api/events', 'GET', undefined, userToken)).data.length, 0);
    assert.equal((await request('/api/bookings/me', 'GET', undefined, userToken)).data[0].eventName, 'Updated Stage Show');
  } finally { server.close(); db.close(); }
});
