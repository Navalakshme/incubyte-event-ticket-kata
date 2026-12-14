import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, money, when, type Auth, type Booking, type Event } from './api';

type Page = 'discover' | 'bookings' | 'manage';
const categories = ['All events', 'concert', 'conference', 'sports', 'theatre'];
const emptyEvent = { code: '', name: '', venue: '', category: 'concert', startsAt: '', priceCents: 0, seatsAvailable: 0 };
const artwork: Record<string, string> = { concert: 'art-concert', conference: 'art-conference', sports: 'art-sports', theatre: 'art-theatre' };
function localDate(iso: string) { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function App() {
  const [auth, setAuth] = useState<Auth | null>(() => { try { return JSON.parse(sessionStorage.getItem('encore-auth') || 'null'); } catch { return null; } });
  const [page, setPage] = useState<Page>('discover');
  const [events, setEvents] = useState<Event[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [category, setCategory] = useState('All events');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ venue: '', from: '', to: '', minPrice: '', maxPrice: '' });
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [credentials, setCredentials] = useState({ email: '', password: '' });
  const [selected, setSelected] = useState<Event | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [edit, setEdit] = useState<Event | null>(null);
  const [eventForm, setEventForm] = useState(emptyEvent);
  const [extraSeats, setExtraSeats] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const refreshId = useRef(0);
  const resetSession = useCallback(() => {
    refreshId.current++;
    sessionStorage.removeItem('encore-auth');
    setAuth(null); setEvents([]); setBookings([]); setPage('discover'); setAuthMode('login');
    setCredentials({ email: '', password: '' }); setNotice(''); setError('');
    setSelected(null); setEdit(null); setEventForm(emptyEvent); setExtraSeats({});
    setCategory('All events'); setQuery(''); setFilters({ venue: '', from: '', to: '', minPrice: '', maxPrice: '' });
  }, []);
  const report = useCallback((err: unknown, authenticated: boolean) => {
    if (authenticated && err instanceof ApiError && err.status === 401) {
      resetSession();
      setError('Your session ended. Please sign in again.');
      return;
    }
    setError(err instanceof Error ? err.message : 'Something went wrong');
    setNotice('');
  }, [resetSession]);
  const refresh = useCallback(async () => {
    if (!auth) return;
    const requestId = ++refreshId.current;
    try {
      const params = new URLSearchParams();
      if (page === 'discover') {
        if (query.trim()) params.set('name', query.trim());
        if (category !== 'All events') params.set('category', category);
        if (filters.venue) params.set('venue', filters.venue);
        if (filters.from) params.set('from', new Date(filters.from).toISOString());
        if (filters.to) params.set('to', new Date(filters.to).toISOString());
        if (filters.minPrice) params.set('minPrice', String(Math.round(Number(filters.minPrice) * 100)));
        if (filters.maxPrice) params.set('maxPrice', String(Math.round(Number(filters.maxPrice) * 100)));
      }
      const [list, mine] = await Promise.all([
        api<Event[]>(`/api/events/search?${params}`, 'GET', undefined, auth.token),
        api<Booking[]>('/api/bookings/me', 'GET', undefined, auth.token)
      ]);
      if (requestId !== refreshId.current) return;
      setEvents(list); setBookings(mine); setError('');
    } catch (err) { if (requestId === refreshId.current) report(err, true); }
  }, [auth, page, query, category, filters, report]);
  useEffect(() => { void refresh(); }, [refresh]);

  const authenticate = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const result = await api<Auth>(`/api/auth/${authMode}`, 'POST', credentials);
      sessionStorage.setItem('encore-auth', JSON.stringify(result)); setAuth(result); setCredentials({ email: '', password: '' });
      setNotice(`Welcome${authMode === 'register' ? ' to Encore' : ' back'}!`);
    } catch (err) { report(err, false); } finally { setBusy(false); }
  };
  const signOut = resetSession;
  const book = async (e: FormEvent) => {
    e.preventDefault(); if (!selected || !auth) return;
    setBusy(true);
    try { await api(`/api/events/${selected.id}/book`, 'POST', { tickets: Number(quantity) }, auth.token); setSelected(null); setNotice('Your tickets are booked! Find them in My bookings.'); await refresh(); }
    catch (err) { report(err, true); } finally { setBusy(false); }
  };
  const cancel = async (booking: Booking) => {
    if (!auth || !confirm(`Cancel ${booking.tickets} ticket${booking.tickets > 1 ? 's' : ''} for ${booking.eventName}?`)) return;
    setBusy(true);
    try { await api(`/api/bookings/${booking.id}/cancel`, 'POST', {}, auth.token); setNotice('Booking cancelled. The seats are available again.'); await refresh(); }
    catch (err) { report(err, true); } finally { setBusy(false); }
  };
  const saveEvent = async (e: FormEvent) => {
    e.preventDefault(); if (!auth) return;
    setBusy(true);
    try {
      const payload = { ...eventForm, startsAt: new Date(eventForm.startsAt).toISOString(), priceCents: Math.round(Number(eventForm.priceCents) * 100), seatsAvailable: Number(eventForm.seatsAvailable) };
      await api(`/api/events${edit ? `/${edit.id}` : ''}`, edit ? 'PUT' : 'POST', payload, auth.token);
      setEdit(null); setEventForm(emptyEvent); setNotice(edit ? 'Event updated.' : 'Event created.'); await refresh();
    } catch (err) { report(err, true); } finally { setBusy(false); }
  };
  const startEdit = (event: Event) => { setEdit(event); setEventForm({ code: event.code, name: event.name, venue: event.venue, category: event.category, startsAt: localDate(event.startsAt), priceCents: event.priceCents / 100, seatsAvailable: event.seatsAvailable }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const removeEvent = async (event: Event) => {
    if (!auth || !confirm(`Delete ${event.name}? Existing booking records will be preserved.`)) return;
    try { await api(`/api/events/${event.id}`, 'DELETE', undefined, auth.token); setNotice('Event deleted.'); await refresh(); }
    catch (err) { report(err, true); }
  };
  const addSeats = async (event: Event) => {
    if (!auth) return;
    try { await api(`/api/events/${event.id}/add-seats`, 'POST', { seats: Number(extraSeats[event.id]) }, auth.token); setExtraSeats(prev => ({ ...prev, [event.id]: '' })); setNotice('Seats added.'); await refresh(); }
    catch (err) { report(err, true); }
  };

  return <div className="min-h-screen bg-[#f6f4ef] text-[#24212a]">
    <header className="site-header"><div className="layout flex items-center justify-between gap-4 py-5">
      <button className="brand" onClick={() => setPage('discover')} aria-label="Encore home"><span className="brand-mark">✳</span> encore<span className="brand-dot">.</span></button>
      <nav className="hidden gap-7 md:flex" aria-label="Main navigation"><button className={page === 'discover' ? 'nav active' : 'nav'} onClick={() => setPage('discover')}>Discover</button>{auth && <button className={page === 'bookings' ? 'nav active' : 'nav'} onClick={() => setPage('bookings')}>My bookings</button>}{auth?.user.role === 'admin' && <button className={page === 'manage' ? 'nav active' : 'nav'} onClick={() => setPage('manage')}>Manage events</button>}</nav>
      <div className="flex items-center gap-3">{auth ? <><span className="hidden text-sm text-[#706a74] sm:inline">{auth.user.email}</span><button className="outline-btn" onClick={signOut}>Log out</button></> : <span className="text-sm text-[#706a74]">Your next great night starts here</span>}</div>
    </div></header>
    {auth && <nav className="mobile-nav" aria-label="Mobile navigation"><button onClick={() => setPage('discover')} className={page === 'discover' ? 'active' : ''}>Discover</button><button onClick={() => setPage('bookings')} className={page === 'bookings' ? 'active' : ''}>Bookings</button>{auth.user.role === 'admin' && <button onClick={() => setPage('manage')} className={page === 'manage' ? 'active' : ''}>Manage</button>}</nav>}
    {notice && <div className="layout mt-5"><div role="status" className="message success">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div></div>}
    {error && <div className="layout mt-5"><div role="alert" className="message failure">{error}<button onClick={() => setError('')} aria-label="Dismiss">×</button></div></div>}

    {!auth ? <main className="layout py-12 md:py-20"><div className="auth-layout"><div className="auth-intro"><div className="eyebrow light">THE GOOD STUFF IS HAPPENING</div><h1>Be there<br/>when it <em>happens.</em></h1><p>Concerts that give you goosebumps. Conversations that change your mind. Moments you’ll talk about for years.</p><div className="hero-decoration">✳ <span>Discover. Book. Show up.</span></div></div><div className="auth-card"><span className="eyebrow">WELCOME TO ENCORE</span><h2>{authMode === 'login' ? 'Good to see you again.' : 'Make room for more moments.'}</h2><p>{authMode === 'login' ? 'Sign in to explore and book your next event.' : 'Create an account and start exploring.'}</p><form onSubmit={authenticate} className="form-stack"><label>Email address<input type="email" required autoComplete="email" value={credentials.email} onChange={e => setCredentials({ ...credentials, email: e.target.value })} placeholder="you@example.com"/></label><label>Password<input type="password" required minLength={8} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={credentials.password} onChange={e => setCredentials({ ...credentials, password: e.target.value })} placeholder="At least 8 characters"/></label><button className="primary-btn w-full" disabled={busy}>{busy ? 'One moment…' : authMode === 'login' ? 'Sign in →' : 'Create account →'}</button></form><div className="auth-switch">{authMode === 'login' ? 'New around here?' : 'Already have an account?'} <button onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setError(''); }}>{authMode === 'login' ? 'Create an account' : 'Sign in'}</button></div></div></div></main> : <main>
      {page === 'discover' && <><section className="hero"><div className="layout hero-inner"><div><span className="eyebrow light">FIND YOUR NEXT STORY</span><h1>Make plans worth<br/><em>looking forward to.</em></h1><p>From intimate stages to big ideas, discover something that moves you.</p><a href="#events" className="hero-link">Explore events <span>↗</span></a></div><div className="hero-orbit" aria-hidden="true"><span className="orbit-star">✳</span><span className="orbit-caption">GOOD TIMES<br/>AHEAD ↗</span></div></div></section><section id="events" className="layout py-14 md:py-20"><div className="section-top"><div><span className="eyebrow">THE LINEUP</span><h2>What’s happening<span className="accent">.</span></h2><p>Something good is just around the corner.</p></div><span className="event-count">{events.length} upcoming {events.length === 1 ? 'event' : 'events'}</span></div><div className="search-panel"><div className="search-main"><span aria-hidden="true">⌕</span><input aria-label="Search events by name" placeholder="Search for an event..." value={query} onChange={e => setQuery(e.target.value)}/></div><div className="filter-grid"><label>Venue<input placeholder="Any venue" value={filters.venue} onChange={e => setFilters({ ...filters, venue: e.target.value })}/></label><label>From<input type="datetime-local" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })}/></label><label>To<input type="datetime-local" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })}/></label><label>Min ₹<input type="number" min="0" placeholder="0" value={filters.minPrice} onChange={e => setFilters({ ...filters, minPrice: e.target.value })}/></label><label>Max ₹<input type="number" min="0" placeholder="Any" value={filters.maxPrice} onChange={e => setFilters({ ...filters, maxPrice: e.target.value })}/></label></div></div><div className="category-row">{categories.map(item => <button key={item} className={category === item ? 'category active' : 'category'} onClick={() => setCategory(item)}>{item === 'All events' ? item : item[0].toUpperCase() + item.slice(1)}</button>)}</div>{events.length ? <div className="event-grid">{events.map((event, index) => <article className="event-card" key={event.id}><div className={`event-art ${artwork[event.category.toLowerCase()] || 'art-other'}`}><span className="art-symbol" aria-hidden="true">{event.category === 'concert' ? '♫' : event.category === 'sports' ? '◉' : event.category === 'theatre' ? '✦' : '✳'}</span><span className="art-number">0{index + 1} / ENCORE</span><span className="date-badge">{new Date(event.startsAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })}</span></div><div className="event-body"><span className="event-type">{event.category.toUpperCase()}</span><h3>{event.name}</h3><p className="event-meta">⌁ {event.venue}<br/>◷ {when(event.startsAt)}</p><div className="event-bottom"><div><small>FROM</small><strong>{money(event.priceCents)}</strong></div><button disabled={event.seatsAvailable < 1 || new Date(event.startsAt) <= new Date()} onClick={() => { setSelected(event); setQuantity(1); setError(''); }} className="book-btn">{event.seatsAvailable < 1 ? 'Sold out' : new Date(event.startsAt) <= new Date() ? 'Started' : 'Book now ↗'}</button></div><div className="seats-note">{event.seatsAvailable} {event.seatsAvailable === 1 ? 'seat' : 'seats'} left</div></div></article>)}</div> : <div className="empty-state"><span>✳</span><h3>No events found</h3><p>Try another search or check back soon for new plans.</p></div>}</section></>}
      {page === 'bookings' && <section className="layout content-section"><span className="eyebrow">YOUR PLANS</span><h1 className="page-heading">My bookings<span className="accent">.</span></h1><p className="page-subtitle">All your good times, in one place.</p>{bookings.length ? <div className="booking-list">{bookings.map(booking => <article className="booking-item" key={booking.id}><div className="booking-icon">✳</div><div className="booking-details"><span className="event-type">BOOKING #{booking.id}</span><h2>{booking.eventName}</h2><p>{when(booking.startsAt)} · {booking.tickets} {booking.tickets === 1 ? 'ticket' : 'tickets'}</p><small>Booked {when(booking.bookedAt)}</small></div><div className="booking-actions"><strong>{money(booking.totalCents)}</strong><span className={booking.status === 'confirmed' ? 'status confirmed' : 'status cancelled'}>{booking.status}</span>{booking.status === 'confirmed' && new Date(booking.startsAt) > new Date() && <button disabled={busy} onClick={() => void cancel(booking)} className="text-btn">Cancel booking</button>}</div></article>)}</div> : <div className="empty-state"><span>✳</span><h3>No bookings yet</h3><p>Your next memorable moment is waiting.</p><button className="primary-btn" onClick={() => setPage('discover')}>Explore events →</button></div>}</section>}
      {page === 'manage' && auth.user.role === 'admin' && <section className="layout content-section"><span className="eyebrow">BACKSTAGE ACCESS</span><h1 className="page-heading">Manage events<span className="accent">.</span></h1><p className="page-subtitle">Create the moments everyone will remember.</p><div className="admin-layout"><div className="admin-form-card"><h2>{edit ? 'Edit event' : 'Add a new event'}</h2><form onSubmit={saveEvent} className="form-stack"><label>Event name<input required value={eventForm.name} onChange={e => setEventForm({ ...eventForm, name: e.target.value })}/></label><div className="two-col"><label>Event code<input required value={eventForm.code} onChange={e => setEventForm({ ...eventForm, code: e.target.value })}/></label><label>Category<select value={eventForm.category} onChange={e => setEventForm({ ...eventForm, category: e.target.value })}>{categories.slice(1).map(c => <option key={c}>{c}</option>)}</select></label></div><label>Venue<input required value={eventForm.venue} onChange={e => setEventForm({ ...eventForm, venue: e.target.value })}/></label><label>Date and time<input required type="datetime-local" value={eventForm.startsAt} onChange={e => setEventForm({ ...eventForm, startsAt: e.target.value })}/></label><div className="two-col"><label>Price (₹)<input required min="0" step="0.01" type="number" value={eventForm.priceCents} onChange={e => setEventForm({ ...eventForm, priceCents: Number(e.target.value) })}/></label><label>Available seats<input required min="0" step="1" type="number" value={eventForm.seatsAvailable} onChange={e => setEventForm({ ...eventForm, seatsAvailable: Number(e.target.value) })}/></label></div><button disabled={busy} className="primary-btn">{edit ? 'Save changes' : 'Create event'} →</button>{edit && <button type="button" className="text-btn" onClick={() => { setEdit(null); setEventForm(emptyEvent); }}>Cancel editing</button>}</form></div><div className="admin-list"><h2>Upcoming lineup <span>{events.length}</span></h2>{events.map(event => <article className="admin-event" key={event.id}><div><span className="event-type">{event.code} · {event.category}</span><h3>{event.name}</h3><p>{when(event.startsAt)} · {event.seatsAvailable} seats</p></div><div className="admin-buttons"><button onClick={() => startEdit(event)}>Edit</button><button onClick={() => void removeEvent(event)} className="danger">Delete</button></div><div className="add-seats"><input aria-label={`Additional seats for ${event.name}`} type="number" min="1" step="1" placeholder="Extra seats" value={extraSeats[event.id] || ''} onChange={e => setExtraSeats({ ...extraSeats, [event.id]: e.target.value })}/><button disabled={!extraSeats[event.id]} onClick={() => void addSeats(event)}>Add seats +</button></div></article>)}{!events.length && <p>No upcoming events yet.</p>}</div></div></section>}
    </main>}
    <footer><div className="layout footer-inner"><span className="brand"><span className="brand-mark">✳</span> encore<span className="brand-dot">.</span></span><p>Made for the moments that matter.</p><span>© {new Date().getFullYear()} Encore</span></div></footer>
    {selected && <div className="modal-backdrop" onClick={() => setSelected(null)}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="booking-title" onClick={e => e.stopPropagation()}><button className="modal-close" aria-label="Close" onClick={() => setSelected(null)}>×</button><span className="eyebrow">YOU'RE ALMOST THERE</span><h2 id="booking-title">Book {selected.name}</h2><p>{when(selected.startsAt)} · {selected.venue}</p><form onSubmit={book} className="form-stack"><label>Number of tickets<input type="number" min="1" max={selected.seatsAvailable} step="1" value={quantity} onChange={e => setQuantity(Number(e.target.value))} required/></label><div className="total-row"><span>Total</span><strong>{money(selected.priceCents * quantity)}</strong></div><button disabled={busy || quantity < 1 || quantity > selected.seatsAvailable} className="primary-btn">{busy ? 'Booking…' : 'Confirm booking →'}</button></form><small>{selected.seatsAvailable} seats available</small></div></div>}
  </div>;
}
export default App;
