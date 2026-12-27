// Firebase setup + all Firestore reads/writes for the web dashboard.
// Uses the same collections as the Android app.
import { initializeApp, getApp, getApps } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  createUserWithEmailAndPassword, setPersistence, browserLocalPersistence,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, orderBy, limit, serverTimestamp, Timestamp, writeBatch, arrayUnion, arrayRemove, deleteField,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { dateKey, monthKey, atTz, fromTz, parseKey } from './util.js';

export const LOGIN_DOMAIN = 'staff.attendance.app';
export const loginToEmail = (l) => {
  const s = String(l || '').trim().toLowerCase();
  return s.includes('@') ? s : `${s}@${LOGIN_DOMAIN}`;
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});

export { onAuthStateChanged, serverTimestamp, Timestamp };

export const login = (id, pw) => signInWithEmailAndPassword(auth, loginToEmail(id), pw);
export const logout = () => signOut(auth);

const C = (name) => collection(db, name);
const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : null);
const tzOf = (v) => (typeof v === 'number' && !Number.isNaN(v) ? v : null);
const num = (v, d = 0) => (typeof v === 'number' && !Number.isNaN(v) ? v : d);

// ------------------------------------------------------------------ mappers
export function mapUser(d) {
  const m = d.data() || {};
  const ll = m.lastLocation || null;
  return {
    id: d.id,
    name: m.name || 'Unnamed',
    loginId: m.loginId || '',
    email: m.email || '',
    phone: m.phone || '',
    contactEmail: m.contactEmail || '',
    designation: m.designation || '',
    role: m.role || 'employee',
    active: m.active !== false,
    // Supplier Portal (labour agency): company name on his workers, name used as 'Paid to' in Accounts, rate per hour.
    supplierCompany: m.supplierCompany || '', supplierPayee: m.supplierPayee || '',
    // External person (not company staff), e.g. an outside driver with an app login; linked worker record.
    external: m.external === true, extWorkerId: m.extWorkerId || '',
    weeklyOffDays: Array.isArray(m.weeklyOffDays) ? m.weeklyOffDays.filter((x) => typeof x === 'number') : [],
    monthlyOffQuota: num(m.monthlyOffQuota, 4),
    createdAt: toDate(m.createdAt),
    forceLogoutAt: toDate(m.forceLogoutAt),
    violationsClearedAt: toDate(m.violationsClearedAt),
    isDriver: m.isDriver === true, driverCheckIn: m.driverCheckIn === true,
    canViewIds: m.canViewIds === true,
    canPushBoq: m.canPushBoq === true,
    canViewAccounts: m.canViewAccounts === true,
    canEditAccounts: m.canEditAccounts === true,
    vehicle: m.vehicle || '',
    tripRatePerKm: typeof m.tripRatePerKm === 'number' ? m.tripRatePerKm : null,
    lastLocation: ll && typeof ll.lat === 'number' && typeof ll.lng === 'number'
      ? { lat: ll.lat, lng: ll.lng, accuracy: num(ll.accuracy), at: toDate(ll.at), checkedIn: ll.checkedIn === true, siteName: ll.siteName || '' }
      : null,
  };
}
export function mapSite(d) {
  const m = d.data() || {};
  return {
    id: d.id, name: m.name || 'Site', address: m.address || '', lat: num(m.lat), lng: num(m.lng),
    radius: num(m.radius, 200), active: m.active !== false, progress: num(m.progress), status: m.status || 'active',
    notes: m.notes || '', projectId: m.projectId || '',
    addedBy: m.addedByEmployee === true ? (m.createdByName || 'staff') : '',
    createdBy: m.createdBy || '',
    approved: m.approved !== false,
  };
}
export function mapProject(d) {
  const m = d.data() || {};
  return {
    id: d.id, name: m.name || 'Project', code: m.code || '', client: m.client || '', description: m.description || '',
    startDate: m.startDate || '', endDate: m.endDate || '', budget: num(m.budget), status: m.status || 'active',
    manager: m.manager || '', siteIds: Array.isArray(m.siteIds) ? m.siteIds : [], createdAt: toDate(m.createdAt),
  };
}
export function mapSession(d) {
  const m = d.data() || {};
  return localise({
    id: d.id, employeeId: m.employeeId || '', employeeName: m.employeeName || '', siteId: m.siteId || '',
    siteName: m.siteName || '', date: m.date || '', month: m.month || '',
    checkIn: toDate(m.checkIn) || new Date(), checkOut: toDate(m.checkOut),
    inLat: m.inLat ?? null, inLng: m.inLng ?? null, inAccuracy: m.inAccuracy ?? null, inDistance: m.inDistance ?? null,
    inOutside: m.inOutside === true, outLat: m.outLat ?? null, outLng: m.outLng ?? null, outDistance: m.outDistance ?? null,
    outOutside: m.outOutside === true, mocked: m.mocked === true, violationMark: m.violationMark === true,
    missedOut: m.missedOut === true, invalid: m.invalid === true, missedFlag: m.missedFlag || '', violationNote: m.violationNote || '', note: m.note || '', status: m.status || '',
    outsideReason: m.outsideReason || '', pinRequest: m.pinRequest === true,
    tz: tzOf(m.tz), outTz: tzOf(m.outTz) ?? tzOf(m.tz), editedAt: toDate(m.editedAt), editedBy: m.editedBy || '',
  });
}
/** Adds inLocal/outLocal (site wall-clock) to a session or worker entry. */
const localise = (o) => Object.assign(o, { inLocal: atTz(o.checkIn, o.tz), outLocal: atTz(o.checkOut, o.outTz ?? o.tz) });
export function mapPetty(d) {
  const m = d.data() || {};
  return {
    id: d.id, employeeId: m.employeeId || '', employeeName: m.employeeName || '', type: m.type || 'expense',
    amount: num(m.amount), category: m.category || '', note: m.note || '', siteId: m.siteId || '', siteName: m.siteName || '', tripId: m.tripId || '',
    receipt: m.receipt || '', hasReceipt: m.hasReceipt === true || !!m.receipt, status: m.status || 'pending', reviewNote: m.reviewNote || '', reviewedBy: m.reviewedBy || '',
    createdByName: m.createdByName || '', createdAt: toDate(m.createdAt), date: m.date || '',
    tz: tzOf(m.tz), createdLocal: atTz(toDate(m.createdAt), tzOf(m.tz)),
  };
}
export function mapUpdate(d) {
  const m = d.data() || {};
  return {
    id: d.id, siteId: m.siteId || '', siteName: m.siteName || '', employeeId: m.employeeId || '',
    employeeName: m.employeeName || '', category: m.category || 'Progress', note: m.note || '',
    progress: typeof m.progress === 'number' ? m.progress : null, photos: Array.isArray(m.photos) ? m.photos : [],
    lat: m.lat ?? null, lng: m.lng ?? null, createdAt: toDate(m.createdAt), date: m.date || '',
    tz: tzOf(m.tz), createdLocal: atTz(toDate(m.createdAt), tzOf(m.tz)),
    editedAt: toDate(m.editedAt), editedBy: m.editedBy || '',
  };
}
export function mapOff(d) {
  const m = d.data() || {};
  return {
    id: d.id, employeeId: m.employeeId || '', employeeName: m.employeeName || '', date: m.date || '',
    month: m.month || '', reason: m.reason || '', status: m.status || 'pending', createdAt: toDate(m.createdAt),
  };
}
export function mapAlert(d) {
  const m = d.data() || {};
  return {
    id: d.id, employeeId: m.employeeId || '', employeeName: m.employeeName || '', siteId: m.siteId || '',
    siteName: m.siteName || '', sessionId: m.sessionId || '', type: m.type || 'left_site',
    lat: m.lat ?? null, lng: m.lng ?? null, distance: m.distance ?? null, at: toDate(m.at), date: m.date || '',
    resolved: m.resolved === true, resolvedBy: m.resolvedBy || '',
    tz: tzOf(m.tz), atLocal: atTz(toDate(m.at), tzOf(m.tz)),
    minutes: num(m.minutes), fromAt: toDate(m.fromAt), note: m.note || '',
  };
}
/** GPS violations (no location for an hour or more) count towards the daily limit. */
export const MAX_DAILY_VIOLATIONS = 5;
export const isGpsViolation = (a) => a.type === 'no_activity' || a.type === 'gps_off';
export const alertLabel = (a) => (a.type === 'no_activity'
  ? `No activity — no GPS location for ${a.minutes >= 60 ? `${Math.floor(a.minutes / 60)} h` : `${a.minutes} min`}`
  : a.type === 'checkin_blocked' ? `Check-in blocked — repeated GPS violations${a.note ? ` (${a.note})` : ''}`
  : a.type === 'gps_off'
  ? 'Location unavailable while checked in'
  : `Left ${a.siteName || 'site'} without checking out${a.distance != null ? ` (${Math.round(a.distance)} m away)` : ''}`);

export function mapSchedule(d) {
  const m = d.data() || {};
  return {
    id: d.id, employeeId: m.employeeId || '', employeeName: m.employeeName || '', siteId: m.siteId || '',
    siteName: m.siteName || '', date: m.date || '', startTime: m.startTime || '', endTime: m.endTime || '', note: m.note || '',
  };
}
export function mapWorker(d) {
  const m = d.data() || {};
  return {
    id: d.id, name: m.name || 'Worker', phone: m.phone || '', company: m.company || '', trade: m.trade || '',
    nationality: m.nationality || '', code: m.code || '', active: m.active !== false, createdAt: toDate(m.createdAt),
    addedBy: m.addedByEmployee === true ? (m.createdBy || 'staff') : '',
    isDriver: m.isDriver === true, vehicle: m.vehicle || '',
  };
}
export function mapWorkerLock(d) {
  const m = d.data() || {};
  return {
    id: d.id, workerId: d.id, recordId: m.recordId || '', sessionId: m.sessionId || '', employeeId: m.employeeId || '',
    employeeName: m.employeeName || '', siteId: m.siteId || '', siteName: m.siteName || '', since: toDate(m.since),
  };
}
export function mapWorkerEntry(d) {
  const m = d.data() || {};
  return localise({
    id: d.id, workerId: m.workerId || '', workerName: m.workerName || '', company: m.company || '', trade: m.trade || '',
    sessionId: m.sessionId || '', employeeId: m.employeeId || '', employeeName: m.employeeName || '',
    siteId: m.siteId || '', siteName: m.siteName || '', date: m.date || '', month: m.month || '',
    checkIn: toDate(m.checkIn) || new Date(), checkOut: toDate(m.checkOut), open: m.open === true, note: m.note || '',
    tz: tzOf(m.tz),
  });
}
export function mapIdInfo(d) {
  const m = d.data() || {};
  const o = { id: d.id, ownerType: m.ownerType || '', updatedAt: toDate(m.updatedAt) };
  for (const k of ID_FIELDS) o[k] = m[k] || '';
  return o;
}
export function mapIdFile(d) {
  const m = d.data() || {};
  return {
    id: d.id, ownerId: m.ownerId || '', ownerType: m.ownerType || '', kind: m.kind || 'other', name: m.name || 'file',
    mime: m.mime || 'application/octet-stream', size: num(m.size), chunks: num(m.chunks, 1), uploadedAt: toDate(m.uploadedAt),
    uploadedBy: m.uploadedBy || '', pending: m.pending === true, requestId: m.requestId || '', ownerName: m.ownerName || '',
    side: m.side || '', // front | back (from the scan wizard)
    title: m.title || '', // heading of an additional document
  };
}
/** Text fields kept in idInfo/{ownerId}. */
export const ID_FIELDS = ['nationality', 'passportNo', 'passportExpiry', 'eidNo', 'eidExpiry', 'siraNo', 'siraExpiry',
  'visaNo', 'visaExpiry', 'mccNo', 'mccExpiry', 'labourCardNo', 'labourCardExpiry', 'idNotes'];

/** Minimum working minutes per day (admin setting, default 8 h). */
// ------------------------------------------------------------------ driver trips
export function mapTrip(d) {
  const m = d.data() || {};
  const n = (v) => (typeof v === 'number' && !Number.isNaN(v) ? v : null);
  return {
    id: d.id,
    employeeId: m.employeeId || '', employeeName: m.employeeName || '',
    vehicle: m.vehicle || '', purpose: m.purpose || '', note: m.note || '',
    status: m.status || 'active',
    startAt: toDate(m.startAt), endAt: toDate(m.endAt), lastAt: toDate(m.lastAt),
    tz: tzOf(m.tz), date: m.date || '', month: m.month || '',
    startLat: n(m.startLat), startLng: n(m.startLng), endLat: n(m.endLat), endLng: n(m.endLng),
    lastLat: n(m.lastLat), lastLng: n(m.lastLng),
    startSiteId: m.startSiteId || '', startSiteName: m.startSiteName || '',
    endSiteId: m.endSiteId || '', endSiteName: m.endSiteName || '',
    siteId: m.siteId || '', siteName: m.siteName || '',
    distanceM: num(m.distanceM), ratePerKm: n(m.ratePerKm), cost: n(m.cost),
    pointsCount: num(m.pointsCount), platform: m.platform || '',
    kind: m.kind || 'driver', driverId: m.driverId || '', driverName: m.driverName || '',
    editedAt: toDate(m.editedAt), editedBy: m.editedBy || '', originalDistanceM: n(m.originalDistanceM),
    gpsDistanceM: n(m.gpsDistanceM), roadDistanceM: n(m.roadDistanceM), kmSource: m.kmSource || '',
    costEntered: m.costEntered === true, costEditedAt: toDate(m.costEditedAt),
    approval: m.approval || '', approvedBy: m.approvedBy || '', approvedAt: toDate(m.approvedAt),
    byOther: m.byOther === true, actualDriver: m.actualDriver || '', mode: m.mode || '', pettyId: m.pettyId || '',
    groupedWith: m.groupedWith || '', costNote: m.costNote || '', chargedBy: m.chargedBy || '',
  };
}
// ---- approval: every trip / ride from TRIP_APPROVAL_FROM needs admin approval; earlier ones count as approved.
export const TRIP_APPROVAL_FROM = '2026-11-25';
export const tripApproved = (t) => t.approval === 'approved' || (!t.approval && (t.date || '') < TRIP_APPROVAL_FROM);
export const tripRejected = (t) => t.approval === 'rejected';
export const tripAwaiting = (t) => !tripApproved(t) && !tripRejected(t);
/** Staff ride with a driver / transport provider still waiting for the provider's charge. */
export const tripNeedsCharge = (t) => t.kind === 'withDriver' && t.status === 'done' && !t.costEntered && !t.groupedWith && !tripRejected(t) && !tripApproved(t);
/** Travel head of a trip: provider / driver name, 'Taxi' or 'RTA'. */
export const tripHead = (t) => (t.kind === 'taxi' ? (t.mode === 'rta' ? 'RTA (metro / bus)' : 'Taxi')
  : t.kind === 'withDriver' ? (t.driverName || 'Company driver') : (t.employeeName || 'Driver'));
export async function setTripApproval(t, approval) {
  const b = writeBatch(db);
  b.update(doc(db, 'trips', t.id), { approval, approvedBy: store.me?.name || '', approvedAt: serverTimestamp() });
  if (t.pettyId && approval) {
    b.update(doc(db, 'petty', t.pettyId), { status: approval === 'approved' ? 'approved' : 'rejected', reviewedBy: store.me?.name || '', reviewedAt: serverTimestamp() });
  }
  await b.commit();
}
/** Admin adds the provider's charge for a staff ride; [groupIds] = other rides of the same car journey (charged once). */
export async function chargeRide(t, amount, { note = '', groupIds = [], actualDriver } = {}) {
  const b = writeBatch(db);
  b.update(doc(db, 'trips', t.id), { cost: Math.round(amount * 100) / 100, costEntered: true, costNote: note, chargedBy: store.me?.name || '',
    groupedWith: '', costEditedAt: serverTimestamp(), ...(actualDriver ? { byOther: true, actualDriver } : {}) });
  groupIds.forEach((id) => b.update(doc(db, 'trips', id), { cost: 0, costEntered: true, groupedWith: t.id, chargedBy: store.me?.name || '', costEditedAt: serverTimestamp() }));
  await b.commit();
}
export const tripsOverlap = (a, b) => {
  const slack = 10 * 60000;
  const ae = (a.endAt || a.startAt), be = (b.endAt || b.startAt);
  return a.startAt && b.startAt && a.startAt - slack <= be && b.startAt - slack <= ae;
};
export const tripKm = (t) => (t.distanceM || 0) / 1000;
export const TRIP_KINDS = { driver: 'Driver trip', taxi: 'Taxi', withDriver: 'With company driver' };
export const tripKindLabel = (t) => (t.kind === 'withDriver' && t.driverName ? `With ${t.driverName}${t.byOther ? ` (${t.actualDriver || 'other driver'})` : ''}`
  : t.kind === 'taxi' && t.mode === 'rta' ? 'RTA (metro / bus)' : TRIP_KINDS[t.kind] || 'Driver trip');
/**
 * Cost of a trip. Driver trip: saved cost, or (still running) km × the rate that will apply.
 * Taxi: the fare entered. Ride with a company driver: km × that driver's rate.
 */
export const tripCost = (t) => {
  if (t.kind === 'taxi') return t.cost || 0;
  // Staff ride: the provider's charge (from TRIP_APPROVAL_FROM); older rides were km × the driver's rate.
  if (t.kind === 'withDriver') {
    if ((t.date || '') >= TRIP_APPROVAL_FROM) return t.costEntered ? (t.cost || 0) : 0;
    return t.cost != null ? t.cost : Math.round(tripKm(t) * (t.ratePerKm ?? tripRateFor(t.driverId)) * 100) / 100;
  }
  return t.cost != null ? t.cost : Math.round(tripKm(t) * tripRateFor(t.employeeId) * 100) / 100;
};
export const tripRateFor = (uid) => {
  const u = store.user(uid);
  return u?.tripRatePerKm != null ? u.tripRatePerKm : (store.settings.tripRatePerKm || 0);
};
export const tripMinutes = (t, now = new Date()) => (t.startAt ? Math.max(0, Math.round(((t.endAt || now) - t.startAt) / 60000)) : 0);
export async function tripsInRange(from, to) {
  const snap = await getDocs(query(C('trips'), where('date', '>=', from), where('date', '<=', to)));
  return snap.docs.map(mapTrip).sort((a, b) => (a.startAt || 0) - (b.startAt || 0));
}
export async function tripsForSites(siteIds) {
  if (!siteIds.length) return [];
  const out = [];
  for (let i = 0; i < siteIds.length; i += 30) {
    const snap = await getDocs(query(C('trips'), where('siteId', 'in', siteIds.slice(i, i + 30))));
    out.push(...snap.docs.map(mapTrip));
  }
  return out.sort((a, b) => (a.startAt || 0) - (b.startAt || 0));
}
/**
 * Road km of a route: GPS points matched to the road map (OpenStreetMap / OSRM) — removes GPS jitter, parked drift
 * and fills gaps. null when the map service can't be reached.
 */
export async function roadKmOf(points) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dist = (a, b) => 2 * R * Math.asin(Math.sqrt(Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2));
  const pts = [];
  for (const p of points) if (!pts.length || dist(pts[pts.length - 1], p) >= 40) pts.push(p);
  if (points.length && pts[pts.length - 1] !== points[points.length - 1]) pts.push(points[points.length - 1]);
  if (pts.length < 2) return 0;
  const coords = (c) => c.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const get = async (url) => {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 15000);
    try { const r = await fetch(url, { signal: ctl.signal }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(tm); }
  };
  let total = 0;
  for (let i = 0; i < pts.length - 1; i += 89) {
    const chunk = pts.slice(i, i + 90);
    const m = await get(`https://router.project-osrm.org/match/v1/driving/${coords(chunk)}?overview=false&tidy=true&gaps=ignore&radiuses=${chunk.map(() => 30).join(';')}`);
    let d = m?.code === 'Ok' && m.matchings?.length ? m.matchings.reduce((a, x) => a + x.distance, 0) : null;
    if (d == null) {
      const r = await get(`https://router.project-osrm.org/route/v1/driving/${coords(chunk)}?overview=false`);
      d = r?.code === 'Ok' && r.routes?.length ? r.routes[0].distance : null;
    }
    if (d == null) return null;
    total += d;
  }
  return total;
}
/**
 * Is the road-map km trustworthy for this trip? Needs a real route (3+ points), can't be shorter than the straight
 * line pick-up → drop-off, and must not be wildly longer than the GPS km.
 */
export function roadKmUsable(t, roadM, line) {
  if (roadM == null || !(roadM > 0) || !line || line.length < 3) return false;
  const a = line[0], b = line[line.length - 1], rad = (x) => (x * Math.PI) / 180;
  const direct = 2 * 6371000 * Math.asin(Math.sqrt(Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2));
  const gps = t.gpsDistanceM ?? t.originalDistanceM ?? t.distanceM;
  if (roadM < direct * 0.95) return false;
  if (gps > 1000 && roadM > gps * 2.2) return false;
  return true;
}
/** Admin: use the road-matched km for a trip (driver trip cost follows km × rate unless the driver typed a cost). */
export function useRoadKm(t, roadM) {
  const data = { distanceM: Math.round(roadM), roadDistanceM: Math.round(roadM), kmSource: 'road', editedAt: serverTimestamp(), editedBy: store.me?.name || '' };
  if (t.originalDistanceM == null) data.originalDistanceM = t.distanceM;
  if (t.gpsDistanceM == null) data.gpsDistanceM = Math.round(t.originalDistanceM ?? t.distanceM);
  if (t.kind === 'driver' && !t.costEntered && t.ratePerKm != null) data.cost = Math.round((roadM / 1000) * t.ratePerKm * 100) / 100;
  return updateDoc(doc(db, 'trips', t.id), data);
}
export async function tripPoints(id) {
  const snap = await getDocs(collection(db, 'trips', id, 'points'));
  return snap.docs.map((d) => { const m = d.data(); return { lat: m.lat, lng: m.lng, at: toDate(m.at) }; })
    .filter((p) => typeof p.lat === 'number' && typeof p.lng === 'number')
    .sort((a, b) => (a.at || 0) - (b.at || 0));
}
/** Admin correction: distance, rate, charged site, purpose. Cost is recalculated. */
/** Taxi companies offered in the trip editor (plus any typed before). */
export const TAXI_COMPANIES = ['Dubai Taxi (RTA)', 'Careem', 'Uber', 'Arabia Taxi', 'Cars Taxi', 'National Taxi', 'City Taxi', 'Hala', 'Sharjah Taxi', 'Abu Dhabi Taxi'];
/**
 * Admin correction of a trip. `type` changes what it was: 'taxi' | 'rta' | 'driver' (own driving trip) | 'wd:<driverId>' (ride with a
 * company driver / transport provider). `fare` is the cost typed (taxi fare, or the driver's charge for a ride).
 */
export async function editTrip(t, { km, ratePerKm, fare, siteId, purpose, vehicle, note, type }) {
  const site = siteId ? store.site(siteId) : null;
  const cur = t.kind === 'taxi' ? (t.mode === 'rta' ? 'rta' : 'taxi') : t.kind === 'withDriver' ? `wd:${t.driverId}` : 'driver';
  type = type || cur;
  const r2 = (v) => Math.round(v * 100) / 100;
  const data = {
    distanceM: Math.round(km * 1000),
    siteId: siteId || '', siteName: site?.name || (siteId ? t.siteName : ''),
    purpose: purpose ?? t.purpose, vehicle: vehicle ?? t.vehicle, note: note ?? t.note,
    editedAt: serverTimestamp(), editedBy: store.me?.name || '',
  };
  if (type === 'taxi' || type === 'rta') {
    Object.assign(data, { kind: 'taxi', mode: type, driverId: '', driverName: '', byOther: false, actualDriver: '', ratePerKm: null, cost: r2(fare ?? t.cost ?? 0) });
  } else if (type.startsWith('wd:')) {
    const d = store.user(type.slice(3)) || store.drivers.find((x) => x.id === type.slice(3));
    Object.assign(data, { kind: 'withDriver', mode: '', driverId: d?.id || t.driverId, driverName: d?.name || t.driverName, ratePerKm: null });
    if (fare != null) Object.assign(data, { cost: r2(fare), costEntered: fare > 0 || t.costEntered === true, chargedBy: store.me?.name || '' });
    else if (cur !== type) Object.assign(data, { cost: 0, costEntered: false });
  } else {
    const rate = ratePerKm != null ? ratePerKm : (t.ratePerKm ?? tripRateFor(t.employeeId));
    Object.assign(data, { kind: 'driver', mode: '', driverId: '', driverName: '', ratePerKm: rate, cost: fare != null ? r2(fare) : r2(km * rate) });
  }
  if (t.originalDistanceM == null) data.originalDistanceM = t.distanceM;
  const b = writeBatch(db);
  b.update(doc(db, 'trips', t.id), data);
  // The staff member's petty cash claim follows the trip: dropped when it is no longer a taxi / RTA, else fare and category updated.
  if (t.pettyId) {
    const pt = store.petty.find((x) => x.id === t.pettyId) || store.pendingPetty.find((x) => x.id === t.pettyId);
    if (data.kind !== 'taxi') {
      b.update(doc(db, 'petty', t.pettyId), { status: 'rejected', reviewedBy: store.me?.name || '', reviewedAt: serverTimestamp(),
        note: `${pt?.note ? pt.note + ' · ' : ''}Trip changed to ${data.driverName ? 'company driver ' + data.driverName : 'driver trip'} — not a staff expense` });
    } else if (!pt || pt.status === 'pending') {
      b.update(doc(db, 'petty', t.pettyId), { amount: data.cost, category: data.mode === 'rta' ? 'Transport - RTA' : 'Transport - Taxi' });
    }
  }
  return b.commit();
}
/** Ends a trip the driver forgot to stop (at the last GPS point). */
export async function endTripNow(t) {
  const rate = t.kind === 'driver' ? tripRateFor(t.employeeId) : null;
  const km = tripKm(t);
  const end = t.lastAt || new Date();
  return updateDoc(doc(db, 'trips', t.id), {
    status: 'done', endAt: Timestamp.fromDate(end), endLat: t.lastLat, endLng: t.lastLng,
    siteId: t.siteId || t.startSiteId, siteName: t.siteName || t.startSiteName,
    durationMin: t.startAt ? Math.round((end - t.startAt) / 60000) : 0,
    ratePerKm: rate, cost: rate == null ? (t.kind === 'taxi' ? (t.cost || 0) : 0) : Math.round(km * rate * 100) / 100, note: (t.note ? t.note + ' · ' : '') + `Ended by ${store.me?.name || 'management'}`,
  });
}
// ------------------------------------------------------------------ driver payments (accounts → admin)
export function mapPayment(d) {
  const m = d.data() || {};
  const status = m.status || '', prev = m.prev && typeof m.prev === 'object' ? m.prev : null;
  // `amount` is what counts in balances: a driver's exception waits for admin (keeps the amount before his change, or 0 if he added it).
  return { id: d.id, employeeId: m.employeeId || '', employeeName: m.employeeName || '', claimed: num(m.amount),
    amount: status === 'exception' ? num(prev?.amount) : status === 'rejected' ? 0 : num(m.amount), date: m.date || '',
    method: m.method || '', note: m.note || '', createdBy: m.createdBy || '', createdAt: toDate(m.createdAt),
    status, reason: m.reason || '', byDriver: m.byDriver === true, prev };
}
/** Admin decides on a payment the driver added / changed himself. */
export function reviewDriverPayment(p, accept) {
  const ref = doc(db, 'driverPayments', p.id), by = { reviewedBy: store.me?.name || '', reviewedAt: serverTimestamp() };
  if (accept) return updateDoc(ref, { status: '', prev: deleteField(), ...by });
  if (p.prev) return updateDoc(ref, { amount: num(p.prev.amount), date: p.prev.date || p.date, method: p.prev.method ?? p.method, note: p.prev.note ?? p.note,
    status: '', prev: deleteField(), reason: `Driver change rejected: ${p.reason}`, ...by });
  return updateDoc(ref, { status: 'rejected', ...by });
}
/** Driver (own login) adds a payment he received or changes one: an exception with his reason until admin accepts. */
export function driverPaymentException(me, existing, { amount, date, method, note, reason }) {
  const data = { employeeId: me.id, employeeName: me.name, amount: Math.round(amount * 100) / 100, date, method, note, reason,
    status: 'exception', byDriver: true, driverAt: serverTimestamp() };
  if (!existing) return addDoc(C('driverPayments'), { ...data, createdBy: me.name, createdById: me.id, createdAt: serverTimestamp() });
  if (existing.status !== 'exception') data.prev = { amount: existing.claimed, date: existing.date, method: existing.method, note: existing.note };
  return updateDoc(doc(db, 'driverPayments', existing.id), data);
}
export const addDriverPayment = ({ driver, amount, date, method, note }) => addDoc(C('driverPayments'), {
  employeeId: driver.id, employeeName: driver.name, amount: Math.round(amount * 100) / 100, date, method, note,
  createdBy: store.me?.name || '', createdById: store.me?.id || '', createdAt: serverTimestamp(),
});
export const updateDriverPayment = (id, { amount, date, method, note }) => updateDoc(doc(db, 'driverPayments', id), {
  amount: Math.round(amount * 100) / 100, date, method, note, editedBy: store.me?.name || '', editedAt: serverTimestamp(),
});
export const deleteDriverPayment = (id) => deleteDoc(doc(db, 'driverPayments', id));
/** Every finished trip of these drivers (all time) — for earned / paid / balance. */
export async function finishedTripsFor(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await getDocs(query(C('trips'), where('employeeId', 'in', ids.slice(i, i + 30))));
    out.push(...snap.docs.map(mapTrip).filter((t) => t.status === 'done' && t.kind === 'driver'));
    // Staff rides with these drivers count in the drivers' accounts too.
    const rides = await getDocs(query(C('trips'), where('driverId', 'in', ids.slice(i, i + 30))));
    out.push(...rides.docs.map(mapTrip).filter((t) => t.status === 'done' && t.kind === 'withDriver'));
  }
  return out.sort((a, b) => (a.startAt || 0) - (b.startAt || 0));
}

// ------------------------------------------------------------------ accounts (admin only)
// Manual income / expense entries. Petty cash given to staff and driver payments are
// added to the accounts automatically (read from their own collections).
export const ACCT_INCOME = ['Cheque deposit', 'Cash deposit', 'Bank transfer received', 'Client payment', 'Owner capital', 'Loan received', 'Refund received', 'Other income'];
export const ACCT_EXPENSE = ['Purchase', 'Supplier payment', 'Salaries & wages', 'Labour supply', 'Rent', 'Utilities', 'Fuel', 'Vehicle & maintenance', 'Transport', 'Tools & equipment', 'Materials', 'Visa & PRO', 'Office expenses', 'Bank charges', 'Other expense'];
export const ACCT_METHODS = ['Cash', 'Cheque', 'Bank transfer', 'Card', 'Online / app'];
export const isBankMethod = (m) => m && m !== 'Cash';
export const DEFAULT_METHOD = 'Bank transfer';
/** Changes every accounts entry and driver payment paid in Cash to Bank transfer. Returns how many changed. */
export async function convertCashToBank() {
  let n = 0;
  for (const col of ['acctEntries', 'driverPayments']) {
    const snap = await getDocs(C(col));
    const todo = snap.docs.filter((d) => { const m = d.data().method; return !m || m === 'Cash'; });
    for (let i = 0; i < todo.length; i += 400) {
      const b = writeBatch(db);
      todo.slice(i, i + 400).forEach((d) => b.update(d.ref, { method: 'Bank transfer' }));
      await b.commit();
    }
    n += todo.length;
  }
  return n;
}
export function mapAcct(d) {
  const m = d.data() || {};
  return {
    id: d.id, source: 'manual', type: m.type === 'income' ? 'income' : 'expense', date: m.date || '', amount: num(m.amount),
    category: m.category || '', method: m.method || 'Bank transfer', reference: m.reference || '', bank: m.bank || '', chequeDate: m.chequeDate || '',
    party: m.party || '', note: m.note || '', siteId: m.siteId || '', siteName: m.siteName || '', projectId: m.projectId || '', projectName: m.projectName || '',
    hasFile: m.hasFile === true, fileName: m.fileName || '', fileMime: m.fileMime || '',
    createdBy: m.createdBy || '', createdAt: toDate(m.createdAt), editedBy: m.editedBy || '', editedAt: toDate(m.editedAt),
  };
}
export const watchAcct = (from, to, cb) => onSnapshot(query(C('acctEntries'), where('date', '>=', from), where('date', '<=', to)),
  (snap) => cb(snap.docs.map(mapAcct)), (e) => { console.error(e); cb(null, e); });
/** Every accounts entry (all dates) — for the overall position at the top of the Accounts page. */
export const watchAcctAll = (cb) => onSnapshot(C('acctEntries'), (snap) => cb(snap.docs.map(mapAcct)), (e) => { console.error(e); cb(null, e); });

// ------------------------------------------------------------------ pending payments (to pay / to receive)
export function mapPending(d) {
  const m = d.data() || {};
  const amount = num(m.amount), paid = num(m.paid);
  return {
    id: d.id, type: m.type === 'receive' ? 'receive' : 'pay', party: m.party || '', category: m.category || '', amount, paid,
    remaining: Math.max(0, Math.round((amount - paid) * 100) / 100), dueDate: m.dueDate || '', note: m.note || '', method: m.method || 'Bank transfer',
    reference: m.reference || '', status: m.status === 'done' ? 'done' : 'open', history: Array.isArray(m.history) ? m.history : [],
    createdBy: m.createdBy || '', createdAt: toDate(m.createdAt),
  };
}
export const watchPending = (cb) => onSnapshot(C('acctPending'), (s) => cb(s.docs.map(mapPending)), (e) => { console.error(e); cb(null, e); });
export async function savePending(id, data) {
  const ref = id ? doc(db, 'acctPending', id) : doc(C('acctPending'));
  await setDoc(ref, {
    ...data, amount: Math.round(Number(data.amount) * 100) / 100,
    ...(id ? { editedBy: store.me?.name || '', editedAt: serverTimestamp() }
      : { status: 'open', paid: 0, history: [], createdBy: store.me?.name || '', createdAt: serverTimestamp() }),
  }, { merge: true });
  return ref.id;
}
export const deletePending = (id) => deleteDoc(doc(db, 'acctPending', id));
export const reopenPending = (p) => updateDoc(doc(db, 'acctPending', p.id), { status: p.paid >= p.amount - 0.005 ? 'done' : 'open' });
/** Pays (or receives) all or part of a pending item: adds the accounts entry and reduces / closes the item. */
export async function payPending(p, { amount, date, method, reference = '', note = '' }) {
  const amt = Math.round(Number(amount) * 100) / 100;
  const b = writeBatch(db);
  const eref = doc(C('acctEntries'));
  const income = p.type === 'receive';
  b.set(eref, {
    type: income ? 'income' : 'expense', date, month: date.slice(0, 7), amount: amt,
    category: p.category || (income ? 'Client payment' : 'Supplier payment'), party: p.party, method, reference, bank: '', chequeDate: '',
    siteId: '', siteName: '', note: [note || p.note, amt < p.remaining ? `part payment (${amt} of ${p.remaining})` : ''].filter(Boolean).join(' · '),
    pendingId: p.id, createdBy: store.me?.name || '', createdById: store.me?.id || '', createdAt: serverTimestamp(),
  });
  const paid = Math.round((p.paid + amt) * 100) / 100;
  b.update(doc(db, 'acctPending', p.id), {
    paid, status: paid >= p.amount - 0.005 ? 'done' : 'open', lastPaidOn: date,
    history: arrayUnion({ date, amount: amt, entryId: eref.id, by: store.me?.name || '' }),
  });
  await b.commit();
  return eref.id;
}

// ------------------------------------------------------------------ account change requests (approval)
export function mapAcctReq(d) {
  const m = d.data() || {};
  return { id: d.id, action: m.action || 'create', target: m.target || 'entry', targetId: m.targetId || '', data: m.data || {}, before: m.before || null,
    file: m.file || null, status: m.status || 'pending', note: m.note || '', requestedBy: m.requestedBy || '', requestedById: m.requestedById || '',
    createdAt: toDate(m.createdAt), decidedBy: m.decidedBy || '', decidedAt: toDate(m.decidedAt) };
}
export const watchAcctRequests = (cb) => onSnapshot(C('acctRequests'),
  (s) => cb(s.docs.map(mapAcctReq).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))), (e) => { console.error(e); cb(null, e); });
/** Asks for a change (entry / pending payment: create, update, delete, pay). An admin applies it later. */
export async function requestAcctChange({ action, target, targetId = '', data = {}, before = null, file = null }) {
  const clean = JSON.parse(JSON.stringify({ data, before }));
  await addDoc(C('acctRequests'), {
    action, target, targetId, data: clean.data, before: clean.before, ...(file ? { file } : {}), status: 'pending',
    requestedBy: store.me?.name || '', requestedById: store.me?.id || '', createdAt: serverTimestamp(),
  });
}
export const cancelAcctRequest = (r) => deleteDoc(doc(db, 'acctRequests', r.id));
export const rejectAcctRequest = (r, note = '') => updateDoc(doc(db, 'acctRequests', r.id), {
  status: 'rejected', note, decidedBy: store.me?.name || '', decidedAt: serverTimestamp(), file: null });
/** Admin: applies the requested change, then marks the request approved. */
export async function approveAcctRequest(r) {
  const d = { ...r.data };
  if (r.target === 'entry') {
    if (r.action === 'delete') {
      const snap = await getDoc(doc(db, 'acctEntries', r.targetId));
      if (snap.exists()) await deleteAcct(mapAcct(snap));
    } else {
      await saveAcct(r.action === 'update' ? r.targetId : null, { ...d, requestedBy: r.requestedBy }, r.file || null);
    }
  } else if (r.target === 'pending') {
    if (r.action === 'delete') await deletePending(r.targetId);
    else if (r.action === 'pay') {
      const snap = await getDoc(doc(db, 'acctPending', r.targetId));
      if (!snap.exists()) throw new Error('That pending payment no longer exists.');
      const p = mapPending(snap);
      if (d.amount > p.remaining + 0.005) throw new Error(`Only ${p.remaining} is still pending — reject this request.`);
      await payPending(p, d);
    } else await savePending(r.action === 'update' ? r.targetId : null, d);
  }
  await updateDoc(doc(db, 'acctRequests', r.id), { status: 'approved', decidedBy: store.me?.name || '', decidedAt: serverTimestamp(), file: null });
}

/** Current cash position (all dates since the opening balance) + pending to pay / receive — for the dashboard card. */
export async function acctPositionNow() {
  const [entries, auto, opening, pend] = await Promise.all([
    getDocs(C('acctEntries')), autoAcctLines('2000-01-01', '2100-12-31'), getAcctOpening(), getDocs(C('acctPending')),
  ]);
  const start = opening.date || '';
  let cash = start ? opening.cash : 0, bank = start ? opening.bank : 0, inc = 0, exp = 0;
  for (const e of [...entries.docs.map(mapAcct), ...auto]) {
    if (start && e.date < start) continue;
    const s = e.type === 'income' ? e.amount : -e.amount;
    if (e.type === 'income') inc += e.amount; else exp += e.amount;
    if (isBankMethod(e.method)) bank += s; else cash += s;
  }
  const open = pend.docs.map(mapPending).filter((p) => p.status === 'open' && p.remaining > 0);
  const today = dateKey(new Date());
  const r = (v) => Math.round(v * 100) / 100;
  const toPay = r(open.filter((p) => p.type === 'pay').reduce((a, p) => a + p.remaining, 0));
  const toGet = r(open.filter((p) => p.type === 'receive').reduce((a, p) => a + p.remaining, 0));
  return { cash: r(cash), bank: r(bank), bal: r(cash + bank), inc: r(inc), exp: r(exp), toPay, toGet, projected: r(cash + bank - toPay + toGet),
    overdue: open.filter((p) => p.dueDate && p.dueDate < today).length, hasOpening: !!start };
}

export async function saveAcct(id, data, file = null) {
  const ref = id ? doc(db, 'acctEntries', id) : doc(C('acctEntries'));
  const site = data.siteId ? store.site(data.siteId) : null;
  const body = {
    ...data, amount: Math.round(Number(data.amount) * 100) / 100, month: (data.date || '').slice(0, 7), siteName: site?.name || '',
    ...(file ? { hasFile: true, fileName: file.name, fileMime: file.mime } : {}),
    ...(id ? { editedBy: store.me?.name || '', editedAt: serverTimestamp() } : { createdBy: store.me?.name || '', createdById: store.me?.id || '', createdAt: serverTimestamp() }),
  };
  const b = writeBatch(db);
  b.set(ref, body, { merge: true });
  if (file) b.set(doc(db, 'acctFiles', ref.id), { base64: file.base64, mime: file.mime, name: file.name });
  await b.commit();
  return ref.id;
}
export async function deleteAcct(e) {
  const b = writeBatch(db);
  b.delete(doc(db, 'acctEntries', e.id));
  if (e.hasFile) b.delete(doc(db, 'acctFiles', e.id));
  await b.commit();
}
export async function removeAcctFile(e) {
  const b = writeBatch(db);
  b.update(doc(db, 'acctEntries', e.id), { hasFile: false, fileName: '', fileMime: '' });
  b.delete(doc(db, 'acctFiles', e.id));
  await b.commit();
}
export async function readAcctFile(id) {
  const d = await getDoc(doc(db, 'acctFiles', id));
  return d.exists() ? d.data() : null;
}
/** Saved names for the accounts form: paidTo (suppliers / payees) and receivedFrom (payers). Shared with the invoicing app. */
export async function getAcctParties() {
  const d = await getDoc(doc(db, 'acctSettings', 'parties'));
  const m = d.exists() ? d.data() : {};
  const l = (k) => [...new Set((Array.isArray(m[k]) ? m[k] : []).map((x) => String(x).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { paidTo: l('paidTo'), receivedFrom: l('receivedFrom') };
}
export const saveAcctParty = (key, name, remove = false) =>
  setDoc(doc(db, 'acctSettings', 'parties'), { [key]: remove ? arrayRemove(name) : arrayUnion(name) }, { merge: true });
/** Opening balance (cash & bank as at a start date) — admin only. */
export async function getAcctOpening() {
  const d = await getDoc(doc(db, 'acctSettings', 'opening'));
  const m = d.exists() ? d.data() : {};
  return { date: m.date || '', cash: num(m.cash), bank: num(m.bank), note: m.note || '' };
}
export const saveAcctOpening = (o) => setDoc(doc(db, 'acctSettings', 'opening'), {
  date: o.date, cash: Math.round(Number(o.cash || 0) * 100) / 100, bank: Math.round(Number(o.bank || 0) * 100) / 100, note: o.note || '',
  updatedBy: store.me?.name || '', updatedAt: serverTimestamp(),
});
/**
 * Balance brought forward to the start of a period (`from`): opening balance + all income − all expenses
 * (manual entries, petty cash given, driver payments) from the opening date up to the day before `from`.
 */
export async function acctBroughtForward(from, opening) {
  const start = opening.date || '2000-01-01';
  const out = { cash: 0, bank: 0 };
  if (opening.date && opening.date <= from) { out.cash = opening.cash; out.bank = opening.bank; }
  if (start >= from) return out;
  const prev = new Date(parseKey(from).getTime() - 86400000);
  const end = dateKey(prev);
  const [snap, auto] = await Promise.all([
    getDocs(query(C('acctEntries'), where('date', '>=', start), where('date', '<=', end))),
    autoAcctLines(start, end),
  ]);
  for (const e of [...snap.docs.map(mapAcct), ...auto]) {
    const k = isBankMethod(e.method) ? 'bank' : 'cash';
    out[k] += e.type === 'income' ? e.amount : -e.amount;
  }
  out.cash = Math.round(out.cash * 100) / 100; out.bank = Math.round(out.bank * 100) / 100;
  return out;
}

/** Automatic expense lines: petty cash given to staff, and payments to drivers. */
export async function autoAcctLines(from, to) {
  const [petty, pays] = await Promise.all([
    // Only "cash given" lines (small, no receipt photos) — not every staff expense with its photo.
    getDocs(query(C('petty'), where('type', '==', 'credit'))),
    getDocs(query(C('driverPayments'), where('date', '>=', from), where('date', '<=', to))),
  ]);
  const out = [];
  for (const d of petty.docs) {
    const t = mapPetty(d);
    const day = t.date || dateKey(t.createdLocal || new Date());
    if (t.type !== 'credit' || t.status === 'rejected' || day < from || day > to) continue;
    out.push({ id: `petty_${t.id}`, source: 'petty', type: 'expense', date: t.date || dateKey(t.createdLocal || new Date()), amount: t.amount,
      category: 'Petty cash given', method: 'Bank transfer', reference: '', party: t.employeeName, note: [t.note, t.createdByName ? `given by ${t.createdByName}` : ''].filter(Boolean).join(' · '),
      siteId: t.siteId, siteName: t.siteName, hasFile: false });
  }
  for (const d of pays.docs) {
    const p = mapPayment(d);
    if (!(p.amount > 0)) continue; // a driver's exception not yet accepted, or rejected
    // Paid to a driver / transport provider: expense under Transport, against that person.
    out.push({ id: `drv_${p.id}`, source: 'driver', type: 'expense', date: p.date, amount: p.amount, category: 'Transport',
      method: p.method || 'Bank transfer', reference: '', party: p.employeeName,
      note: ['Driver payment', p.note, p.createdBy ? `by ${p.createdBy}` : ''].filter(Boolean).join(' · '), siteId: '', siteName: '', hasFile: false });
  }
  return out;
}

export async function deleteTrip(id) {
  const pts = await getDocs(collection(db, 'trips', id, 'points'));
  for (let i = 0; i < pts.docs.length; i += 400) {
    const b = writeBatch(db);
    pts.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  await deleteDoc(doc(db, 'trips', id));
}

export const minDayMins = () => Math.round((store.settings?.minDailyHours || 8) * 60);
/** A finished day (not today with someone still on site) that is below the minimum. */
export const isShortDay = (date, mins, stillOpen = false) => mins > 0 && mins < minDayMins() && !(stillOpen && date === dateKey(new Date()));
/**
 * Per worker per day: on-site work (overlapping entries merged), total time from the first entry to the last exit
 * (work + travel between sites) and the travel in between. Key `${workerId}|${date}`.
 */
export const maxTravelMins = () => {
  const v = store.settings?.maxTravelMins;
  return typeof v === 'number' && v >= 0 ? v : 60;
};
/**
 * Work and total time for one person's day from [startMs, endMs] intervals: overlaps are merged (work),
 * each gap between two sites counts as travel up to the travel limit, total = work + travel.
 */
export function dayTimes(iv) {
  if (!iv.length) return { work: 0, travel: 0, total: 0 };
  iv = [...iv].sort((a, b) => a[0] - b[0]);
  const cap = maxTravelMins();
  let work = 0, travel = 0, [cs, ce] = iv[0];
  for (const [s, e] of iv.slice(1)) {
    if (s <= ce) { ce = Math.max(ce, e); continue; }
    work += ce - cs;
    const gap = (s - ce) / 60000;
    travel += cap > 0 ? Math.min(gap, cap) : gap;
    cs = s; ce = e;
  }
  work += ce - cs;
  const w = Math.max(0, Math.round(work / 60000));
  const t = Math.round(travel);
  return { work: w, travel: t, total: w + t };
}
export function workerDayTimes(entries) {
  const by = new Map();
  const now = Date.now();
  for (const e of entries) {
    const k = `${e.workerId}|${e.date}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push([e.checkIn.getTime(), e.checkOut ? e.checkOut.getTime() : now, e.siteName || '', e]);
  }
  const out = new Map();
  for (const [k, iv] of by) {
    iv.sort((a, b) => a[0] - b[0]);
    const lastE = iv.reduce((m, x) => (x[1] >= m[1] ? x : m), iv[0])[3];
    const { work: w, total } = dayTimes(iv);
    const sites = [];
    iv.forEach((x) => { if (x[2] && sites[sites.length - 1] !== x[2]) sites.push(x[2]); });
    out.set(k, { work: w, total, travel: total - w, firstEntry: iv[0][3], lastEntry: lastE, open: iv.some((x) => !x[3].checkOut), sites });
  }
  return out;
}
export const saveSettings = (data) => setDoc(doc(db, 'settings', 'general'), data, { merge: true });
export const saveWorkerRate = (workerId, dailyRate) =>
  setDoc(doc(db, 'workerRates', workerId), { dailyRate, updatedAt: serverTimestamp(), updatedBy: store.me?.name || '' });

export const sessionMinutes = (s, now = new Date()) =>
  Math.max(0, Math.round(((s.checkOut || now) - s.checkIn) / 60000));
export const sessionFlagged = (s) => s.inOutside || s.outOutside || s.mocked || s.violationMark || s.missedOut;

// ------------------------------------------------------------------ roles
// admin   = full access incl. accounts (petty cash, budgets) and staff logins
// manager = everything operational, but no accounts and no staff-login admin
export const isAdmin = () => store.me?.role === 'admin';
/** Admin, or someone admin allowed to view Accounts (read-only). */
export const canSeeAccounts = () => isAdmin() || store.me?.canViewAccounts === true || store.me?.canEditAccounts === true;
/** 'admin' (full), 'editor' (changes wait for admin approval) or 'viewer' (read-only). */
export const acctMode = () => (isAdmin() ? 'admin' : store.me?.canEditAccounts ? 'editor' : 'viewer');
/** An employee who only has the Accounts permission (no other dashboard pages). */
/** Admin, or someone admin allowed to push BOQs to projects / sites. */
export const canPushBoq = () => isAdmin() || store.me?.canPushBoq === true;
export const isLimited = () => !['admin', 'manager'].includes(store.me?.role);
export const isManagerOrAdmin = () => ['admin', 'manager'].includes(store.me?.role);
export const ROLE_LABEL = { admin: 'Admin', manager: 'Manager', employee: 'Employee', docs: 'Document clerk', supplier: 'Supplier' };

// ------------------------------------------------------------------ live store
// One set of listeners shared by every page. Pages subscribe with store.on().
export const store = {
  me: null, users: [], sites: [], projects: [], open: [], today: [], schedulesToday: [],
  pendingPetty: [], pendingOff: [], monthOff: [], petty: [], alerts: [], loaded: false, error: null,
  workers: [], workerLocks: [], idInfo: [], idFiles: [], _wToday: [], _wOpen: [], requests: [], settings: { minDailyHours: 8, tripRatePerKm: 0, maxTravelMins: 60 }, rates: {}, _tToday: [], _tActive: [], payments: [],
  _subs: [], _listeners: new Set(), _day: null, errors: {},
  on(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); },
  emit() { this._listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); },
  start() {
    this.stop();
    const now = new Date();
    this._day = dateKey(now);
    this.errors = {};
    const LABELS = { _wToday: 'external worker attendance', _wOpen: 'external workers on site', workerLocks: 'external worker locks',
      workers: 'external workers', requests: 'change requests', _tToday: 'driver trips', _tActive: 'trips in progress', idInfo: 'ID details', idFiles: 'ID copies' };
    const sub = (q, key, mapper, after) => this._subs.push(onSnapshot(q, (snap) => {
      this[key] = snap.docs.map(mapper);
      delete this.errors[key];
      if (after) after(this[key]);
      this.emit();
    }, (e) => { console.error(key, e); this.error = e; this.errors[key] = `${LABELS[key] || key}: ${e.code || e.message}`; this.emit(); }));
    const byName = (a, b) => a.name.localeCompare(b.name);
    sub(C('users'), 'users', mapUser, (l) => { l.sort(byName); this.loaded = true; });
    sub(C('sites'), 'sites', mapSite, (l) => l.sort(byName));
    sub(C('projects'), 'projects', mapProject, (l) => l.sort(byName));
    sub(query(C('attendance'), where('status', '==', 'open')), 'open', mapSession);
    sub(query(C('attendance'), where('date', '==', this._day)), 'today', mapSession, (l) => l.sort((a, b) => a.checkIn - b.checkIn));
    sub(query(C('schedules'), where('date', '==', this._day)), 'schedulesToday', mapSchedule);
    if (isAdmin()) sub(query(C('petty'), where('status', '==', 'pending')), 'pendingPetty', mapPetty);
    sub(query(C('offDays'), where('status', '==', 'pending')), 'pendingOff', mapOff);
    sub(query(C('alerts'), where('resolved', '==', false)), 'alerts', mapAlert, (l) => l.sort((a, b) => (b.at || 0) - (a.at || 0)));
    sub(query(C('offDays'), where('month', '==', monthKey(now))), 'monthOff', mapOff);
    if (isAdmin()) sub(query(C('petty'), orderBy('createdAt', 'desc'), limit(3000)), 'petty', mapPetty);
    sub(C('extWorkers'), 'workers', mapWorker, (l) => l.sort(byName));
    sub(C('workerLocks'), 'workerLocks', mapWorkerLock);
    sub(query(C('changeRequests'), where('status', '==', 'pending')), 'requests', mapRequest, (l) => l.sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0)));
    this._subs.push(onSnapshot(doc(db, 'settings', 'general'), (d) => {
      const m = (d.exists() ? d.data() : null) || {};
      this.settings = {
        minDailyHours: typeof m.minDailyHours === 'number' && m.minDailyHours > 0 ? m.minDailyHours : 8,
        tripRatePerKm: typeof m.tripRatePerKm === 'number' && m.tripRatePerKm >= 0 ? m.tripRatePerKm : 0,
        // most travel counted for one gap between two sites (0 = no limit)
        maxTravelMins: typeof m.maxTravelMins === 'number' && m.maxTravelMins >= 0 ? m.maxTravelMins : 60,
      };
      this.emit();
    }, () => {}));
    if (isAdmin()) {
      this._subs.push(onSnapshot(C('workerRates'), (snap) => {
        this.rates = Object.fromEntries(snap.docs.map((d) => [d.id, num(d.data().dailyRate)]));
        this.emit();
      }, () => {}));
    }
    // Today's worker entries PLUS any still open from earlier (e.g. checked in before midnight).
    sub(query(C('workerAttendance'), where('date', '==', this._day)), '_wToday', mapWorkerEntry);
    sub(query(C('workerAttendance'), where('open', '==', true)), '_wOpen', mapWorkerEntry);
    if (isAdmin()) sub(C('driverPayments'), 'payments', mapPayment, (l) => l.sort((a, b) => (b.date || '').localeCompare(a.date || '')));
    // Driver trips: today's plus any still running from before midnight.
    sub(query(C('trips'), where('date', '==', this._day)), '_tToday', mapTrip);
    sub(query(C('trips'), where('status', '==', 'active')), '_tActive', mapTrip);
    // Last 45 days of trips (from the approval start) — for "trips to approve" and travel spend.
    if (isAdmin()) {
      const since = [TRIP_APPROVAL_FROM, dateKey(new Date(Date.now() - 45 * 86400000))].sort().pop();
      sub(query(C('trips'), where('date', '>=', since)), 'tripsRecent', mapTrip);
    }
    sub(C('idInfo'), 'idInfo', mapIdInfo);
    sub(C('idFiles'), 'idFiles', mapIdFile, (l) => l.sort((a, b) => (a.uploadedAt || 0) - (b.uploadedAt || 0)));
    this._tick = setInterval(() => {
      if (dateKey(new Date()) !== this._day) this.start(); else this.emit();
    }, 30000);
  },
  stop() {
    this._subs.forEach((u) => u()); this._subs = [];
    if (this._tick) clearInterval(this._tick);
  },
  get employees() { return this.users.filter((u) => u.role === 'employee'); },
  get activeEmployees() { return this.users.filter((u) => u.role === 'employee' && u.active); },
  user(id) { return this.users.find((u) => u.id === id) || null; },
  site(id) { return this.sites.find((s) => s.id === id) || null; },
  project(id) { return this.projects.find((p) => p.id === id) || null; },
  get workersToday() {
    const m = new Map();
    [...this._wToday, ...this._wOpen].forEach((e) => m.set(e.id, e));
    return [...m.values()];
  },
  /** Finished trips / rides waiting for admin approval (last 45 days). */
  get tripsToApprove() { return (this.tripsRecent || []).filter((t) => t.status === 'done' && tripAwaiting(t)); },
  get tripsToday() {
    const m = new Map();
    [...this._tToday, ...this._tActive].forEach((t) => m.set(t.id, t));
    return [...m.values()].sort((a, b) => (b.startAt || 0) - (a.startAt || 0));
  },
  get tripsActive() { return this._tActive; },
  /** Drivers / transport providers: staff drivers plus external workers who also drive (no login; admin enters their charges). */
  get drivers() {
    return [...this.users.filter((u) => u.isDriver && u.active),
      ...this.workers.filter((w) => w.isDriver && w.active).map((w) => ({ id: w.id, name: w.name, phone: w.phone, vehicle: w.vehicle, isDriver: true, external: true, company: w.company }))]
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  /** External workers on site now — from open attendance entries (works even if a lock is missing). */
  get extOnSite() {
    const m = new Map();
    for (const e of this._wOpen) {
      const prev = m.get(e.workerId);
      if (!prev || e.checkIn > prev.since) {
        m.set(e.workerId, { workerId: e.workerId, recordId: e.id, sessionId: e.sessionId, employeeId: e.employeeId, employeeName: e.employeeName,
          siteId: e.siteId, siteName: e.siteName, since: e.checkIn, name: e.workerName });
      }
    }
    for (const l of this.workerLocks) if (!m.has(l.workerId)) m.set(l.workerId, { ...l, name: '' });
    return [...m.values()];
  },
  worker(id) { return this.workers.find((w) => w.id === id) || null; },
  workerLock(id) { return this.extOnSite.find((l) => l.workerId === id) || null; },
  info(ownerId) { return this.idInfo.find((i) => i.id === ownerId) || null; },
  files(ownerId) { return this.idFiles.filter((f) => f.ownerId === ownerId && !f.pending); },
  get pendingSites() { return this.sites.filter((s) => !s.approved && s.status !== 'rejected'); },
};

/** Today's status for every active employee. */
/** Drivers (taxi work profile) don't check in, so they're left out of attendance unless asked for. */
export function staffStatuses({ drivers = false } = {}) {
  const now = new Date();
  const today = dateKey(now);
  const order = { onDuty: 0, done: 1, off: 2, notIn: 3 };
  return store.activeEmployees.filter((u) => drivers || !u.isDriver || u.driverCheckIn).map((u) => {
    const sessions = store.today.filter((s) => s.employeeId === u.id);
    const open = store.open.find((s) => s.employeeId === u.id) || null;
    const off = u.weeklyOffDays.includes(isoWeekday(now)) ||
      store.monthOff.some((o) => o.employeeId === u.id && o.date === today && o.status === 'approved');
    let state = 'notIn';
    if (open) state = 'onDuty'; else if (sessions.length) state = 'done'; else if (off) state = 'off';
    let minutes = sessions.filter((s) => s.checkOut).reduce((a, s) => a + sessionMinutes(s), 0);
    if (open) minutes += sessionMinutes(open, now);
    return { user: u, state, sessions, open, minutes, forgot: !!open && open.date !== today };
  }).sort((a, b) => order[a.state] - order[b.state] || a.user.name.localeCompare(b.user.name));
}
export const isoWeekday = (d) => (d.getDay() === 0 ? 7 : d.getDay());

// ------------------------------------------------------------------ queries (one-off)
export async function sessionsInRange(from, to) {
  const snap = await getDocs(query(C('attendance'), where('date', '>=', from), where('date', '<=', to)));
  return snap.docs.map(mapSession).sort((a, b) => a.checkIn - b.checkIn);
}
/** Check-ins where staff said "I am at the site — the site pin is wrong" (waiting for the office). */
export async function pinRequests() {
  const q = await getDocs(query(C('attendance'), where('pinRequest', '==', true)));
  return q.docs.map(mapSession).filter((s) => s.inLat != null && s.inLng != null);
}
/** Move a site's pin to where staff actually check in; clears those requests. */
export async function moveSitePin(siteId, lat, lng, sessions) {
  const b = writeBatch(db);
  b.update(doc(db, 'sites', siteId), { lat, lng, pinMovedAt: serverTimestamp(), pinMovedBy: store.me?.name || '' });
  sessions.forEach((s) => b.update(doc(db, 'attendance', s.id), { pinRequest: false, pinDone: 'moved' }));
  return b.commit();
}
/** Keep the site pin; clear the requests. */
export async function ignorePinRequests(sessions) {
  const b = writeBatch(db);
  sessions.forEach((s) => b.update(doc(db, 'attendance', s.id), { pinRequest: false, pinDone: 'kept' }));
  return b.commit();
}
export async function sessionsForSites(siteIds) {
  if (!siteIds.length) return [];
  const out = [];
  for (let i = 0; i < siteIds.length; i += 30) {
    const snap = await getDocs(query(C('attendance'), where('siteId', 'in', siteIds.slice(i, i + 30))));
    out.push(...snap.docs.map(mapSession));
  }
  return out.sort((a, b) => a.checkIn - b.checkIn);
}
export async function updatesInRange(from, to) {
  const snap = await getDocs(query(C('siteUpdates'), where('date', '>=', from), where('date', '<=', to)));
  return snap.docs.map(mapUpdate).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
export async function updatesForSites(siteIds) {
  if (!siteIds.length) return [];
  const out = [];
  for (let i = 0; i < siteIds.length; i += 30) {
    const snap = await getDocs(query(C('siteUpdates'), where('siteId', 'in', siteIds.slice(i, i + 30))));
    out.push(...snap.docs.map(mapUpdate));
  }
  return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
export async function recentUpdates(n = 40) {
  const snap = await getDocs(query(C('siteUpdates'), orderBy('createdAt', 'desc'), limit(n)));
  return snap.docs.map(mapUpdate);
}
export async function offDaysForMonth(month) {
  const snap = await getDocs(query(C('offDays'), where('month', '==', month)));
  return snap.docs.map(mapOff);
}
export async function offDaysInRange(from, to) {
  const snap = await getDocs(query(C('offDays'), where('date', '>=', from), where('date', '<=', to)));
  return snap.docs.map(mapOff);
}
export async function schedulesForDate(date) {
  const snap = await getDocs(query(C('schedules'), where('date', '==', date)));
  return snap.docs.map(mapSchedule).sort((a, b) => a.employeeName.localeCompare(b.employeeName) || a.startTime.localeCompare(b.startTime));
}
export async function trackForDay(uid, date) {
  const snap = await getDocs(query(collection(db, 'users', uid, 'track'), where('date', '==', date)));
  return snap.docs.map((d) => ({ lat: d.data().lat, lng: d.data().lng, at: toDate(d.data().at) }))
    .filter((p) => typeof p.lat === 'number').sort((a, b) => (a.at || 0) - (b.at || 0));
}
export async function getMe(uid) {
  const d = await getDoc(doc(db, 'users', uid));
  return d.exists() ? mapUser(d) : null;
}

// ------------------------------------------------------------------ writes
export const saveSite = async (id, data) => {
  if (id) await setDoc(doc(db, 'sites', id), data, { merge: true });
  else await addDoc(C('sites'), { ...data, createdAt: serverTimestamp() });
};
export const deleteSite = (id) => deleteDoc(doc(db, 'sites', id));
export const approveSite = (id, ok) => updateDoc(doc(db, 'sites', id),
  ok ? { approved: true } : { approved: false, active: false, status: 'rejected' });
/** Admin "Allow check-in": earlier GPS violations stop counting towards the block. */
export const clearViolations = (uid) => updateDoc(doc(db, 'users', uid), { violationsClearedAt: serverTimestamp(), violationsClearedBy: store.me?.name || '' });
/** Today's GPS violations per employee (from open alerts). */
export function violationsToday() {
  const k = dateKey(new Date()), out = {};
  for (const a of store.alerts) if (isGpsViolation(a) && a.date === k) out[a.employeeId] = (out[a.employeeId] || 0) + 1;
  return out;
}
export const resolveAlert = (id, by) => updateDoc(doc(db, 'alerts', id), { resolved: true, resolvedBy: by, resolvedAt: serverTimestamp() });
export async function alertsInRange(from, to) {
  const snap = await getDocs(query(C('alerts'), where('date', '>=', from), where('date', '<=', to)));
  return snap.docs.map(mapAlert).sort((a, b) => (a.at || 0) - (b.at || 0));
}

export async function saveProject(id, data) {
  let pid = id;
  if (id) await setDoc(doc(db, 'projects', id), data, { merge: true });
  else pid = (await addDoc(C('projects'), { ...data, createdAt: serverTimestamp() })).id;
  // Tag sites with their project so the link works in both directions.
  const batch = writeBatch(db);
  for (const s of store.sites) {
    const inProject = data.siteIds.includes(s.id);
    if (inProject && s.projectId !== pid) batch.update(doc(db, 'sites', s.id), { projectId: pid, projectName: data.name });
    if (!inProject && s.projectId === pid) batch.update(doc(db, 'sites', s.id), { projectId: '', projectName: '' });
  }
  await batch.commit();
  return pid;
}
export const deleteProject = (id) => deleteDoc(doc(db, 'projects', id));

export const updateUser = (id, data) => setDoc(doc(db, 'users', id), data, { merge: true });

export async function createStaff({ loginId, password, name, phone, designation, role, weeklyOffDays, monthlyOffQuota, ...extra }) {
  const second = getApps().find((a) => a.name === 'staffCreator') || initializeApp(firebaseConfig, 'staffCreator');
  const sAuth = getAuth(second);
  const email = loginToEmail(loginId);
  const cred = await createUserWithEmailAndPassword(sAuth, email, password);
  const uid = cred.user.uid;
  await signOut(sAuth);
  await setDoc(doc(db, 'users', uid), {
    name, loginId: loginId.trim(), email, phone, designation, role, active: true,
    weeklyOffDays, monthlyOffQuota, createdAt: serverTimestamp(), ...extra,
  });
  return uid;
}

export function addSchedule(emp, site, date, startTime, endTime, note) {
  return addDoc(C('schedules'), {
    employeeId: emp.id, employeeName: emp.name, siteId: site.id, siteName: site.name,
    date: dateKey(date), month: monthKey(date), startTime, endTime, note, createdAt: serverTimestamp(),
  });
}
export const deleteSchedule = (id) => deleteDoc(doc(db, 'schedules', id));

export async function closeSession(s, at) {
  await updateDoc(doc(db, 'attendance', s.id), {
    checkOut: Timestamp.fromDate(at), durationMin: Math.round((at - s.checkIn) / 60000), status: 'closed',
    note: `${s.note} [closed by management]`.trim(), ...(s.tz != null ? { outTz: s.tz } : {}),
  });
  await closeWorkersForSession(s.id, at);
}
export async function deleteSession(id) {
  await deleteDoc(doc(db, 'attendance', id));
  const snap = await getDocs(query(C('workerAttendance'), where('sessionId', '==', id)));
  const b = writeBatch(db);
  snap.docs.forEach((d) => {
    b.delete(d.ref);
    const lk = store.workerLock(d.data().workerId);
    if (lk && lk.recordId === d.id) b.delete(doc(db, 'workerLocks', lk.workerId));
  });
  await b.commit();
}

// ------------------------------------------------------------------ log out an online employee
/** Sign this person out of the app on every phone (Android + iPhone web app). */
export const forceLogout = (uid) => updateDoc(doc(db, 'users', uid), {
  forceLogoutAt: serverTimestamp(), forceLogoutBy: store.me?.name || 'management',
});

// ------------------------------------------------------------------ admin corrections
/**
 * Admin: change a check-in's times (entered as site-local wall-clock Dates).
 * `outWall` null keeps it open. External workers on the same check-in follow the new times.
 */
export async function editSessionTimes(s, inWall, outWall, { applyWorkers = true, reason = '' } = {}) {
  const tz = s.tz;
  const newIn = fromTz(inWall, tz);
  const newOut = outWall ? fromTz(outWall, s.outTz ?? tz) : null;
  if (newOut && newOut <= newIn) throw new Error('Check-out must be after check-in.');
  const day = atTz(newIn, tz) || newIn;
  const data = {
    checkIn: Timestamp.fromDate(newIn), date: dateKey(day), month: monthKey(day),
    editedBy: store.me?.name || 'admin', editedAt: serverTimestamp(),
    note: `${s.note ? `${s.note} ` : ''}[times edited by ${store.me?.name || 'admin'}${reason ? `: ${reason}` : ''}]`.trim(),
  };
  if (!s.editedAt) data.originalCheckIn = Timestamp.fromDate(s.checkIn);
  if (!s.editedAt && s.checkOut) data.originalCheckOut = Timestamp.fromDate(s.checkOut);
  if (newOut) Object.assign(data, { checkOut: Timestamp.fromDate(newOut), durationMin: Math.round((newOut - newIn) / 60000), status: 'closed' });
  await updateDoc(doc(db, 'attendance', s.id), data);
  if (!applyWorkers) return;
  const snap = await getDocs(query(C('workerAttendance'), where('sessionId', '==', s.id)));
  const near = (a, b) => a && b && Math.abs(a - b) < 90000;
  for (const d of snap.docs) {
    const e = mapWorkerEntry(d);
    let eIn = near(e.checkIn, s.checkIn) ? newIn : new Date(Math.max(e.checkIn, newIn));
    let eOut = e.checkOut ? (near(e.checkOut, s.checkOut) ? newOut || e.checkOut : e.checkOut) : null;
    if (newOut && eOut && eOut > newOut) eOut = newOut;
    if (newOut && eIn > newOut) eIn = newOut;
    const ed = atTz(eIn, e.tz ?? tz) || eIn;
    const upd = { checkIn: Timestamp.fromDate(eIn), date: dateKey(ed), month: monthKey(ed) };
    if (eOut) Object.assign(upd, { checkOut: Timestamp.fromDate(eOut), durationMin: Math.round((eOut - eIn) / 60000) });
    if (!e.open && !eOut && newOut) Object.assign(upd, { checkOut: Timestamp.fromDate(newOut), durationMin: Math.round((newOut - eIn) / 60000) });
    await updateDoc(d.ref, upd);
  }
  // A check-in that is now closed must free its workers.
  if (newOut) await closeWorkersForSession(s.id, newOut);
}

/** Admin: delete every check-in of one employee on one day (and the worker time tied to them). */
export async function deleteWorkDay(employeeId, date) {
  const snap = await getDocs(query(C('attendance'), where('employeeId', '==', employeeId), where('date', '==', date)));
  for (const d of snap.docs) await deleteSession(d.id);
  return snap.size;
}

/** Admin: edit an external worker entry's times (site-local wall clock). */
export async function editWorkerEntryTimes(e, inWall, outWall) {
  const newIn = fromTz(inWall, e.tz);
  const newOut = outWall ? fromTz(outWall, e.tz) : null;
  if (newOut && newOut <= newIn) throw new Error('End must be after start.');
  const day = atTz(newIn, e.tz) || newIn;
  const upd = { checkIn: Timestamp.fromDate(newIn), date: dateKey(day), month: monthKey(day), note: `${e.note ? `${e.note} ` : ''}[times edited by ${store.me?.name || 'admin'}]` };
  if (newOut) Object.assign(upd, { checkOut: Timestamp.fromDate(newOut), durationMin: Math.round((newOut - newIn) / 60000) });
  await updateDoc(doc(db, 'workerAttendance', e.id), upd);
  if (newOut && e.open) await closeWorkerEntry({ ...e, checkIn: newIn }, newOut);
}

async function deleteWhere(col, field, value) {
  const snap = await getDocs(query(C(col), where(field, '==', value)));
  for (let i = 0; i < snap.docs.length; i += 400) {
    const b = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  return snap.size;
}

/**
 * Admin: delete a staff member's profile (their login can no longer use the app or dashboard).
 * With `records`, also deletes their attendance, worker time they logged, schedules, off-days, alerts and ID documents.
 * Petty cash entries are always kept for the accounts.
 */
export async function deleteEmployee(u, { records = false } = {}) {
  if (u.id === store.me?.id) throw new Error('You cannot delete your own account.');
  let n = 0;
  if (records) {
    for (const l of store.workerLocks.filter((x) => x.employeeId === u.id)) await deleteDoc(doc(db, 'workerLocks', l.workerId));
    n += await deleteWhere('attendance', 'employeeId', u.id);
    n += await deleteWhere('workerAttendance', 'employeeId', u.id);
    n += await deleteWhere('schedules', 'employeeId', u.id);
    n += await deleteWhere('offDays', 'employeeId', u.id);
    n += await deleteWhere('alerts', 'employeeId', u.id);
    for (const f of store.files(u.id)) { await deleteIdFile(f); n++; }
    await deleteDoc(doc(db, 'idInfo', u.id)).catch(() => {});
  }
  await deleteDoc(doc(db, 'users', u.id));
  return n;
}

// ------------------------------------------------------------------ external workers
export async function saveWorker(id, data) {
  if (id) { await setDoc(doc(db, 'extWorkers', id), data, { merge: true }); return id; }
  return (await addDoc(C('extWorkers'), { ...data, active: true, createdAt: serverTimestamp(), createdBy: store.me?.name || '' })).id;
}
export const deleteWorker = (id) => deleteDoc(doc(db, 'extWorkers', id));

/** End a worker's open entry (and free their lock) at `at`. */
export async function closeWorkerEntry(entry, at = new Date(), note = '') {
  const end = at < entry.checkIn ? entry.checkIn : at;
  const b = writeBatch(db);
  b.update(doc(db, 'workerAttendance', entry.id), {
    checkOut: Timestamp.fromDate(end), durationMin: Math.round((end - entry.checkIn) / 60000), open: false,
    ...(note ? { note } : {}),
  });
  const lk = store.workerLock(entry.workerId);
  if (lk && lk.recordId === entry.id) b.delete(doc(db, 'workerLocks', lk.workerId));
  await b.commit();
}
export async function closeWorkersForSession(sessionId, at) {
  const snap = await getDocs(query(C('workerAttendance'), where('sessionId', '==', sessionId), where('open', '==', true)));
  for (const d of snap.docs) await closeWorkerEntry(mapWorkerEntry(d), at, 'closed by management');
}
/** Free a lock whose entry is gone or already closed (e.g. phone lost connection). */
export async function releaseWorkerLock(lock, at = new Date()) {
  if (lock.recordId) {
    const d = await getDoc(doc(db, 'workerAttendance', lock.recordId));
    if (d.exists() && d.data().open === true) return closeWorkerEntry(mapWorkerEntry(d), at, 'released by management');
  }
  await deleteDoc(doc(db, 'workerLocks', lock.workerId));
}
/** Management: add workers to an employee's open check-in (same rules as the app — one site at a time). */
export async function addWorkersToSession(session, workers) {
  const busy = [];
  const now = new Date();
  const start = now - session.checkIn <= 15 * 60000 ? session.checkIn : now;
  for (const w of workers) {
    const lockRef = doc(db, 'workerLocks', w.id);
    const lock = await getDoc(lockRef);
    if (lock.exists()) {
      const m = lock.data();
      if (m.sessionId !== session.id) busy.push(`${w.name} is already with ${m.employeeName} at ${m.siteName}`);
      continue;
    }
    const rec = doc(C('workerAttendance'));
    const b = writeBatch(db);
    b.set(rec, {
      workerId: w.id, workerName: w.name, company: w.company, trade: w.trade, sessionId: session.id,
      employeeId: session.employeeId, employeeName: session.employeeName, siteId: session.siteId, siteName: session.siteName,
      date: dateKey(atTz(start, session.tz) || start), month: monthKey(atTz(start, session.tz) || start),
      checkIn: Timestamp.fromDate(start), open: true, ...(session.tz != null ? { tz: session.tz } : {}),
      note: `added by ${store.me?.name || 'management'}`, createdAt: serverTimestamp(),
    });
    b.set(lockRef, {
      recordId: rec.id, sessionId: session.id, employeeId: session.employeeId, employeeName: session.employeeName,
      siteId: session.siteId, siteName: session.siteName, since: Timestamp.fromDate(start),
    });
    await b.commit();
  }
  return busy;
}

export const entryMinutes = (e, now = new Date()) => Math.max(0, Math.round(((e.checkOut || now) - e.checkIn) / 60000));
export async function workerEntriesForSites(siteIds) {
  if (!siteIds.length) return [];
  const out = [];
  for (let i = 0; i < siteIds.length; i += 30) {
    const snap = await getDocs(query(C('workerAttendance'), where('siteId', 'in', siteIds.slice(i, i + 30))));
    out.push(...snap.docs.map(mapWorkerEntry));
  }
  return out.sort((a, b) => a.checkIn - b.checkIn);
}

export async function workerEntriesInRange(from, to) {
  const snap = await getDocs(query(C('workerAttendance'), where('date', '>=', from), where('date', '<=', to)));
  return snap.docs.map(mapWorkerEntry).sort((a, b) => a.checkIn - b.checkIn);
}
export const deleteWorkerEntry = (id) => deleteDoc(doc(db, 'workerAttendance', id));

// ------------------------------------------------------------------ ID documents
export const saveIdInfo = (ownerId, ownerType, data) =>
  setDoc(doc(db, 'idInfo', ownerId), { ...data, ownerType, updatedAt: serverTimestamp() }, { merge: true });

const CHUNK = 700000; // characters of base64 per Firestore doc (limit is 1 MiB)
export async function uploadIdFile({ ownerId, ownerType, ownerName, kind, name, mime, base64, pending = false, requestId = '', side = '', title = '' }) {
  const ref = doc(C('idFiles'));
  const n = Math.max(1, Math.ceil(base64.length / CHUNK));
  const b = writeBatch(db);
  for (let i = 0; i < n; i++) b.set(doc(db, 'idFiles', ref.id, 'chunks', String(i)), { d: base64.slice(i * CHUNK, (i + 1) * CHUNK) });
  b.set(ref, {
    ownerId, ownerType, ownerName, kind, name, mime, size: Math.round(base64.length * 0.75), chunks: n,
    uploadedAt: serverTimestamp(), uploadedBy: store.me?.name || '', uploadedById: store.me?.id || '',
    ...(pending ? { pending: true, requestId } : {}),
    ...(side ? { side } : {}),
    ...(title ? { title } : {}),
  });
  await b.commit();
  return ref.id;
}
export async function readIdFile(f) {
  const snap = await getDocs(collection(db, 'idFiles', f.id, 'chunks'));
  const parts = snap.docs.map((d) => [Number(d.id), d.data().d || '']).sort((a, b) => a[0] - b[0]);
  return parts.map((p) => p[1]).join('');
}
export async function deleteIdFile(f) {
  const snap = await getDocs(collection(db, 'idFiles', f.id, 'chunks'));
  const b = writeBatch(db);
  snap.docs.forEach((d) => b.delete(d.ref));
  b.delete(doc(db, 'idFiles', f.id));
  await b.commit();
}

export function addPetty({ emp, type, amount, category, note, site, me }) {
  const now = new Date();
  return addDoc(C('petty'), {
    employeeId: emp.id, employeeName: emp.name, type, amount, category, note,
    siteId: site?.id || '', siteName: site?.name || '', receipt: '', status: 'approved',
    createdBy: me.id, createdByName: me.name, date: dateKey(now), month: monthKey(now), createdAt: serverTimestamp(),
  });
}
export async function reviewPetty(id, approve, reviewer, note = '') {
  await updateDoc(doc(db, 'petty', id), { status: approve ? 'approved' : 'rejected', reviewedBy: reviewer, reviewNote: note, reviewedAt: serverTimestamp() });
  // A taxi / RTA fare from a ride: the ride follows the petty decision.
  const t = [...(store.pendingPetty || []), ...(store.petty || [])].find((x) => x.id === id);
  if (t?.tripId) updateDoc(doc(db, 'trips', t.tripId), { approval: approve ? 'approved' : 'rejected', approvedBy: reviewer, approvedAt: serverTimestamp() }).catch(() => {});
}
export async function deletePetty(id) {
  await deleteDoc(doc(db, 'petty', id));
  deleteDoc(doc(db, 'pettyFiles', id)).catch(() => {}); // its receipt photo, if any
}
export const reviewOff = (id, approve) => updateDoc(doc(db, 'offDays', id), { status: approve ? 'approved' : 'rejected' });
export const deleteUpdate = (id) => deleteDoc(doc(db, 'siteUpdates', id));
export const editUpdate = (id, data) => updateDoc(doc(db, 'siteUpdates', id), {
  ...data, editedAt: serverTimestamp(), editedBy: store.me?.name || '',
});

// ------------------------------------------------------------------ Documents Portal: change requests
export function mapRequest(d) {
  const m = d.data() || {};
  return {
    id: d.id, type: m.type || 'update', targetType: m.targetType || 'worker', targetId: m.targetId || '', targetName: m.targetName || '',
    fields: m.fields || {}, info: m.info || {}, newFileIds: Array.isArray(m.newFileIds) ? m.newFileIds : [],
    deleteFileIds: Array.isArray(m.deleteFileIds) ? m.deleteFileIds : [], note: m.note || '', status: m.status || 'pending',
    submittedBy: m.submittedBy || '', submittedById: m.submittedById || '', submittedAt: toDate(m.submittedAt),
    reviewedBy: m.reviewedBy || '', reviewNote: m.reviewNote || '', reviewedAt: toDate(m.reviewedAt), resultId: m.resultId || '',
  };
}
/** Live listener for any collection/query (used by the portal, which has its own small store). */
export function watch(name, mapper, cb, filters = []) {
  const q = filters.length ? query(C(name), ...filters.map(([f, op, v]) => where(f, op, v))) : C(name);
  return onSnapshot(q, (snap) => cb(snap.docs.map(mapper)), (e) => { console.error(e); cb(null, e); });
}
export const newRequestId = () => doc(C('changeRequests')).id;
export const submitRequest = (id, data) => setDoc(doc(db, 'changeRequests', id), {
  ...data, status: 'pending', submittedBy: store.me?.name || '', submittedById: store.me?.id || '', submittedAt: serverTimestamp(),
});
export const withdrawRequest = async (r) => {
  for (const f of store.idFiles.filter((x) => x.requestId === r.id && x.pending)) await deleteIdFile(f);
  await deleteDoc(doc(db, 'changeRequests', r.id));
};

/**
 * Admin approves a portal request: creates/updates the person, saves ID numbers,
 * makes uploaded copies official and removes the copies marked for deletion.
 * `login` = { loginId, password } is needed only for a new LLCT staff member.
 */
export async function approveRequest(r, login = null) {
  let id = r.targetId;
  const f = r.fields || {};
  if (r.type === 'new' && r.targetType === 'worker') {
    id = await saveWorker(null, { name: f.name || r.targetName, phone: f.phone || '', company: f.company || '', trade: f.trade || '', code: f.code || '' });
  } else if (r.type === 'new' && r.targetType === 'staff') {
    if (!login?.loginId || !login?.password) throw new Error('Enter a login ID and password for the new staff member.');
    id = await createStaff({ loginId: login.loginId, password: login.password, name: f.name || r.targetName, phone: f.phone || '',
      designation: f.designation || '', role: 'employee', weeklyOffDays: [], monthlyOffQuota: 4 });
  } else if (r.targetType === 'worker') {
    const upd = {};
    ['name', 'phone', 'company', 'trade', 'code'].forEach((k) => { if (f[k] !== undefined) upd[k] = f[k]; });
    if (Object.keys(upd).length) await saveWorker(id, upd);
  } else {
    const upd = {};
    ['name', 'phone', 'designation'].forEach((k) => { if (f[k] !== undefined) upd[k] = f[k]; });
    if (Object.keys(upd).length) await updateUser(id, upd);
  }
  const name = f.name || r.targetName;
  if (r.info && Object.keys(r.info).length) await saveIdInfo(id, r.targetType, { ...r.info, name });
  for (const fid of r.newFileIds) {
    await updateDoc(doc(db, 'idFiles', fid), { pending: false, ownerId: id, ownerType: r.targetType, ownerName: name, approvedBy: store.me?.name || '' });
  }
  for (const fid of r.deleteFileIds) {
    const file = store.idFiles.find((x) => x.id === fid);
    if (file) await deleteIdFile(file);
  }
  await updateDoc(doc(db, 'changeRequests', r.id), { status: 'approved', reviewedBy: store.me?.name || '', reviewedAt: serverTimestamp(), resultId: id });
  return id;
}
export async function rejectRequest(r, note = '') {
  for (const fid of r.newFileIds) {
    const file = store.idFiles.find((x) => x.id === fid);
    if (file) await deleteIdFile(file);
  }
  await updateDoc(doc(db, 'changeRequests', r.id), { status: 'rejected', reviewNote: note, reviewedBy: store.me?.name || '', reviewedAt: serverTimestamp() });
}

// ------------------------------------------------------------------ company documents
// Trade licenses, Chamber of Commerce, WC insurance… (companyDocs) with files in chunks (companyFiles).
export const COMPANY_DOC_TYPES = [
  { key: 'tradeLicense', label: 'LLCT trade license (Dubai)' },
  { key: 'adTradeLicense', label: 'Abu Dhabi LLCT trade license' },
  { key: 'chamber', label: 'Chamber of Commerce certificate' },
  { key: 'wcInsurance', label: "WC insurance (workmen's compensation)" },
  { key: 'vat', label: 'VAT / TRN certificate' },
  { key: 'estCard', label: 'Establishment card (immigration)' },
  { key: 'mohre', label: 'MOHRE / labour establishment card' },
  { key: 'tenancy', label: 'Office tenancy contract / Ejari' },
  { key: 'tplInsurance', label: 'Third-party liability insurance' },
  { key: 'medical', label: 'Staff medical insurance' },
  { key: 'moa', label: 'Memorandum of association (MOA)' },
];
/** Company documents are flagged this many days before they expire. */
export const COMPANY_RENEW_DAYS = 15;
export function daysUntil(v) {
  if (!v) return null;
  const d = parseKey(v);
  if (Number.isNaN(d.getTime())) return null;
  return Math.round((d - parseKey(dateKey(new Date()))) / 86400000);
}
export function companyDueState(v) {
  const n = daysUntil(v);
  if (n == null) return '';
  return n < 0 ? 'expired' : n <= COMPANY_RENEW_DAYS ? 'soon' : 'ok';
}
export function mapCompanyDoc(d) {
  const m = d.data() || {};
  return { id: d.id, key: m.key || '', title: m.title || 'Document', number: m.number || '', issueDate: m.issueDate || '',
    expiry: m.expiry || '', notes: m.notes || '', custom: m.custom === true, updatedAt: toDate(m.updatedAt) };
}
export function mapCompanyFile(d) {
  const m = d.data() || {};
  return { id: d.id, docId: m.docId || '', name: m.name || 'file', mime: m.mime || 'application/octet-stream', size: num(m.size),
    chunks: num(m.chunks, 1), uploadedAt: toDate(m.uploadedAt), uploadedBy: m.uploadedBy || '', kind: 'company' };
}
export const watchCompanyDocs = (cb) => onSnapshot(C('companyDocs'), (s) => cb(s.docs.map(mapCompanyDoc)), (e) => { console.error(e); cb(null, e); });
export const watchCompanyFiles = (cb) => onSnapshot(C('companyFiles'),
  (s) => cb(s.docs.map(mapCompanyFile).sort((a, b) => (a.uploadedAt || 9e15) - (b.uploadedAt || 9e15))), (e) => { console.error(e); cb(null, e); });
export async function saveCompanyDoc({ id = null, key = '', title, number = '', issueDate = '', expiry = '', notes = '', custom = false }) {
  const ref = id ? doc(db, 'companyDocs', id) : (key && !custom ? doc(db, 'companyDocs', key) : doc(C('companyDocs')));
  await setDoc(ref, { key, title, number, issueDate, expiry, notes, custom, updatedAt: serverTimestamp(), updatedBy: store.me?.name || '' }, { merge: true });
  return ref.id;
}
export async function uploadCompanyFile({ docId, name, mime, base64 }) {
  const ref = doc(C('companyFiles'));
  const n = Math.max(1, Math.ceil(base64.length / CHUNK));
  // Up to 10 MB: the pieces go in several writes (one write is limited to 10 MB), the file entry last,
  // so nobody sees a half-uploaded copy.
  for (let s = 0; s < n; s += 8) {
    const b = writeBatch(db);
    for (let i = s; i < Math.min(n, s + 8); i++) b.set(doc(db, 'companyFiles', ref.id, 'chunks', String(i)), { d: base64.slice(i * CHUNK, (i + 1) * CHUNK) });
    await b.commit();
  }
  await setDoc(ref, { docId, name, mime, size: Math.round(base64.length * 0.75), chunks: n, uploadedAt: serverTimestamp(), uploadedBy: store.me?.name || '' });
  return ref.id;
}
export async function readCompanyFile(f) {
  const snap = await getDocs(collection(db, 'companyFiles', f.id, 'chunks'));
  return snap.docs.map((d) => [Number(d.id), d.data().d || '']).sort((a, b) => a[0] - b[0]).map((x) => x[1]).join('');
}
export async function deleteCompanyFile(f) {
  const snap = await getDocs(collection(db, 'companyFiles', f.id, 'chunks'));
  const b = writeBatch(db);
  snap.docs.forEach((d) => b.delete(d.ref));
  b.delete(doc(db, 'companyFiles', f.id));
  await b.commit();
}
export async function deleteCompanyDoc(id, files) {
  for (const f of files.filter((x) => x.docId === id)) await deleteCompanyFile(f);
  await deleteDoc(doc(db, 'companyDocs', id));
}

// ------------------------------------------------------------------ BOQs (bill of quantities) pushed to projects / sites
// boqs/{id}: { title, ref, projectId, projectName, client, clientId, clientSnap, siteIds[] (empty = every site of the project),
//   siteNames[], items: [{ section, name, desc, qty, unit }], notes, source, updatedAt, updatedBy, createdAt, createdBy }
// Staff see the BOQs for their site in the phone app, print them and load the lines into a service report / delivery note.
export function mapBoq(d) {
  const m = d.data() || {};
  const items = Array.isArray(m.items) ? m.items.map((i) => ({
    section: String(i?.section || ''), name: String(i?.name || ''), desc: String(i?.desc || ''),
    qty: Number(i?.qty) || 0, unit: String(i?.unit || ''),
  })) : [];
  return {
    id: d.id, title: m.title || 'BOQ', ref: m.ref || '', projectId: m.projectId || '', projectName: m.projectName || '',
    client: m.client || '', clientId: m.clientId || '', clientSnap: m.clientSnap || null,
    siteIds: Array.isArray(m.siteIds) ? m.siteIds : [], siteNames: Array.isArray(m.siteNames) ? m.siteNames : [],
    items, notes: m.notes || '', source: m.source || '',
    updatedAt: toDate(m.updatedAt), updatedBy: m.updatedBy || '', createdAt: toDate(m.createdAt), createdBy: m.createdBy || '',
  };
}
export const watchBoqs = (cb) => onSnapshot(C('boqs'), (s) => cb(s.docs.map(mapBoq)
  .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))), (e) => { console.error(e); cb(null, e); });
export const watchProjectsOnly = (cb) => onSnapshot(C('projects'), (s) => cb(s.docs.map(mapProject).sort((a, b) => a.name.localeCompare(b.name))),
  (e) => { console.error(e); cb(null, e); });
export const watchSitesOnly = (cb) => onSnapshot(C('sites'), (s) => cb(s.docs.map(mapSite).sort((a, b) => a.name.localeCompare(b.name))),
  (e) => { console.error(e); cb(null, e); });
export async function saveBoq(id, data) {
  const items = (data.items || []).map((i) => ({
    section: String(i.section || '').trim(), name: String(i.name || '').trim(), desc: String(i.desc || '').trim(),
    qty: Math.round((Number(i.qty) || 0) * 1000) / 1000, unit: String(i.unit || '').trim(),
  })).filter((i) => i.name || i.desc || i.section);
  const ref = id ? doc(db, 'boqs', id) : doc(C('boqs'));
  await setDoc(ref, {
    ...data, items, updatedAt: serverTimestamp(), updatedBy: store.me?.name || '',
    ...(id ? {} : { createdAt: serverTimestamp(), createdBy: store.me?.name || '' }),
  }, { merge: true });
  return ref.id;
}
export const deleteBoq = (id) => deleteDoc(doc(db, 'boqs', id));
/** Quotations from LLCT Invoicing to start a BOQ from (all of them for people who see every document, else their own). */
export async function listQuotations() {
  const map = (d) => ({ id: d.id, ...d.data() });
  try {
    return (await getDocs(query(C('inv_docs'), where('type', '==', 'quotation')))).docs.map(map);
  } catch (e) {
    const s = await getDocs(query(C('inv_docs'), where('type', '==', 'quotation'), where('createdBy', '==', auth.currentUser?.uid || '')));
    return s.docs.map(map);
  }
}

// ------------------------------------------------------------------ petty cash receipts kept apart from the records
// pettyFiles/{pettyId} = { d: base64, employeeId }. The petty records stay small, so the dashboard
// (which keeps petty cash live) loads fast; a receipt photo is fetched only when someone looks at it.
const _receipts = new Map();
export async function pettyReceipt(t) {
  if (t.receipt) return t.receipt;
  if (!t.hasReceipt) return '';
  if (!_receipts.has(t.id)) {
    _receipts.set(t.id, getDoc(doc(db, 'pettyFiles', t.id)).then((d) => (d.exists() ? d.data().d || '' : ''))
      .catch((e) => { _receipts.delete(t.id); throw e; }));
  }
  return _receipts.get(t.id);
}
/** How many loaded petty records still carry their receipt photo inside the record. */
export const inlineReceipts = () => (store.petty || []).filter((t) => t.receipt).length;
/** Moves receipt photos out of the petty records into pettyFiles (admin). Safe to run again. */
export async function movePettyReceipts(progress = () => {}) {
  const snap = await getDocs(query(C('petty'), where('receipt', '>', '')));
  const docs = snap.docs.filter((d) => d.data().receipt);
  let done = 0, b = writeBatch(db), inBatch = 0, bytes = 0;
  for (const d of docs) {
    const m = d.data();
    b.set(doc(db, 'pettyFiles', d.id), { d: m.receipt, employeeId: m.employeeId || '' });
    b.update(d.ref, { receipt: '', hasReceipt: true });
    inBatch++; bytes += m.receipt.length;
    if (inBatch >= 8 || bytes > 6e6) { await b.commit(); done += inBatch; progress(done, docs.length); b = writeBatch(db); inBatch = 0; bytes = 0; }
  }
  if (inBatch) { await b.commit(); done += inBatch; progress(done, docs.length); }
  return done;
}

// ------------------------------------------------------------------ missed sign-outs
// A check-in left open past its day. Management gives a yellow or red flag: the session is closed at the last
// GPS point and marked invalid (the day counts as absent). The employee sees a red popup and writes an
// explanation; management then accepts it (valid day, optional real check-out time) or keeps it absent (red flag).
export function mapMissed(d) {
  const m = d.data() || {};
  return {
    id: d.id, sessionId: m.sessionId || d.id, employeeId: m.employeeId || '', employeeName: m.employeeName || '', date: m.date || '',
    siteName: m.siteName || '', checkIn: toDate(m.checkIn), closedAt: toDate(m.closedAt), lastSeen: toDate(m.lastSeen),
    flag: m.flag || 'yellow', status: m.status || 'asked', note: m.note || '', askedBy: m.askedBy || '', askedAt: toDate(m.askedAt),
    explanation: m.explanation || '', explainedAt: toDate(m.explainedAt), decision: m.decision || '', decisionNote: m.decisionNote || '',
    decidedBy: m.decidedBy || '', decidedAt: toDate(m.decidedAt),
  };
}
export const watchMissed = (cb) => onSnapshot(C('missedOuts'), (s) => cb(s.docs.map(mapMissed)
  .sort((a, b) => (b.askedAt || 0) - (a.askedAt || 0))), (e) => { console.error(e); cb(null, e); });
/** Last GPS point of this person while checked in, after the check-in (or null). */
export function lastSeenFor(s) {
  const u = store.user(s.employeeId);
  const ll = u?.lastLocation;
  return ll?.at && ll.at > s.checkIn ? ll.at : null;
}
export async function flagMissed(s, flag, note = '') {
  const end = lastSeenFor(s) || s.checkIn;
  const b = writeBatch(db);
  b.update(doc(db, 'attendance', s.id), {
    checkOut: Timestamp.fromDate(end), durationMin: Math.round((end - s.checkIn) / 60000), status: 'closed',
    missedOut: true, invalid: true, missedFlag: flag, note: `${s.note} [not signed out — ${flag} flag]`.trim(), ...(s.tz != null ? { outTz: s.tz } : {}),
  });
  b.set(doc(db, 'missedOuts', s.id), {
    sessionId: s.id, employeeId: s.employeeId, employeeName: s.employeeName, date: s.date, siteName: s.siteName,
    checkIn: Timestamp.fromDate(s.checkIn), closedAt: Timestamp.fromDate(end), lastSeen: lastSeenFor(s) ? Timestamp.fromDate(end) : null,
    flag, status: 'asked', note, askedBy: store.me?.name || '', askedAt: serverTimestamp(),
  });
  await b.commit();
  await closeWorkersForSession(s.id, end).catch(() => {});
}
/** Explanation accepted: the day is valid again (check-out at the time given), the flag stays on record. */
export async function acceptMissed(m, outAt, note = '') {
  const b = writeBatch(db);
  const up = { invalid: false };
  if (outAt && m.checkIn && outAt > m.checkIn) { up.checkOut = Timestamp.fromDate(outAt); up.durationMin = Math.round((outAt - m.checkIn) / 60000); }
  b.update(doc(db, 'attendance', m.sessionId), up);
  b.update(doc(db, 'missedOuts', m.id), { status: 'accepted', decision: 'accepted', decisionNote: note, decidedBy: store.me?.name || '', decidedAt: serverTimestamp() });
  await b.commit();
}
/** Explanation not satisfactory (or none): absent with a red flag. */
export async function rejectMissed(m, note = '') {
  const b = writeBatch(db);
  b.update(doc(db, 'attendance', m.sessionId), { invalid: true, missedFlag: 'red' });
  b.update(doc(db, 'missedOuts', m.id), { status: 'absent', flag: 'red', decision: 'absent', decisionNote: note, decidedBy: store.me?.name || '', decidedAt: serverTimestamp() });
  await b.commit();
}
