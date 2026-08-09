import { createClient } from "@supabase/supabase-js";

const supabaseUrl = "https://kqnjqunwdkzltbelysbm.supabase.co";
const supabaseKey = "sb_publishable_MJ0IdcOer3K3F95UZTV8CQ_7OUGiToi";

export const supabase = createClient(supabaseUrl, supabaseKey);

// ---- converting between the website's naming and the database's naming ----

function classToRow(cls) {
  return {
    id: cls.id,
    date: cls.date,
    time: cls.time,
    class_type: cls.classType,
    custom_name: cls.customName || "",
    description: cls.description || "",
    format: cls.format,
    capacity: cls.capacity,
    price: cls.price,
    series_id: cls.seriesId || null,
  };
}
function rowToClass(row) {
  return {
    id: row.id,
    date: row.date,
    time: row.time,
    classType: row.class_type,
    customName: row.custom_name || "",
    description: row.description || "",
    format: row.format,
    capacity: row.capacity,
    price: row.price,
    seriesId: row.series_id,
  };
}

function bookingToRow(classId, b) {
  return {
    id: b.id,
    class_id: classId,
    name: b.name,
    phone: b.phone,
    method: b.method || null,
    paid: !!b.paid,
    released: !!b.released,
    waitlisted: !!b.waitlisted,
    status: b.status || "active",
    notes: b.notes || {},
    booked_at: b.bookedAt || Date.now(),
  };
}
function rowToBooking(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    method: row.method,
    paid: row.paid,
    released: row.released,
    waitlisted: row.waitlisted,
    status: row.status,
    notes: row.notes || {},
    bookedAt: row.booked_at,
  };
}

function notifToRow(n) {
  return { id: n.id, message: n.message, ts: n.ts || Date.now() };
}
function rowToNotif(row) {
  return { id: row.id, message: row.message, ts: row.ts };
}

function flattenBookings(bookingsObj) {
  const out = [];
  Object.entries(bookingsObj || {}).forEach(([classId, list]) => {
    (list || []).forEach((b) => out.push({ classId, b }));
  });
  return out;
}

// ---- loading everything when the app opens ----

export async function loadFromSupabase() {
  const [classesRes, bookingsRes, notifsRes] = await Promise.all([
    supabase.from("classes").select("*"),
    supabase.from("bookings").select("*"),
    supabase.from("notifications").select("*"),
  ]);
  if (classesRes.error) throw classesRes.error;
  if (bookingsRes.error) throw bookingsRes.error;
  if (notifsRes.error) throw notifsRes.error;

  const classes = (classesRes.data || []).map(rowToClass);

  const bookings = {};
  (bookingsRes.data || []).forEach((row) => {
    const b = rowToBooking(row);
    if (!bookings[row.class_id]) bookings[row.class_id] = [];
    bookings[row.class_id].push(b);
  });

  const notifications = (notifsRes.data || [])
    .map(rowToNotif)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));

  const isEmpty = classes.length === 0 && bookingsRes.data.length === 0 && notifsRes.data.length === 0;

  return { data: { classes, bookings, notifications }, isEmpty };
}

// ---- saving changes back to the three tables ----
// This looks at what changed between the old data and the new data, and
// writes only what's needed: new/updated rows get saved, removed rows get deleted.

export async function syncToSupabase(previous, next) {
  const prevClasses = (previous && previous.classes) || [];
  const prevBookingsFlat = flattenBookings(previous && previous.bookings);
  const prevNotifs = (previous && previous.notifications) || [];

  const nextClasses = next.classes || [];
  const nextBookingsFlat = flattenBookings(next.bookings);
  const nextNotifs = next.notifications || [];

  const nextClassIds = new Set(nextClasses.map((c) => c.id));
  const nextBookingIds = new Set(nextBookingsFlat.map(({ b }) => b.id));
  const nextNotifIds = new Set(nextNotifs.map((n) => n.id));

  const classesToDelete = prevClasses.filter((c) => !nextClassIds.has(c.id)).map((c) => c.id);
  const bookingsToDelete = prevBookingsFlat.filter(({ b }) => !nextBookingIds.has(b.id)).map(({ b }) => b.id);
  const notifsToDelete = prevNotifs.filter((n) => !nextNotifIds.has(n.id)).map((n) => n.id);

  // save new/changed rows
  if (nextClasses.length > 0) {
    const { error } = await supabase.from("classes").upsert(nextClasses.map(classToRow));
    if (error) throw error;
  }
  if (nextBookingsFlat.length > 0) {
    const { error } = await supabase
      .from("bookings")
      .upsert(nextBookingsFlat.map(({ classId, b }) => bookingToRow(classId, b)));
    if (error) throw error;
  }
  if (nextNotifs.length > 0) {
    const { error } = await supabase.from("notifications").upsert(nextNotifs.map(notifToRow));
    if (error) throw error;
  }

  // remove rows that no longer exist on the website's side
  if (bookingsToDelete.length > 0) {
    const { error } = await supabase.from("bookings").delete().in("id", bookingsToDelete);
    if (error) throw error;
  }
  if (classesToDelete.length > 0) {
    const { error } = await supabase.from("classes").delete().in("id", classesToDelete);
    if (error) throw error;
  }
  if (notifsToDelete.length > 0) {
    const { error } = await supabase.from("notifications").delete().in("id", notifsToDelete);
    if (error) throw error;
  }
}
