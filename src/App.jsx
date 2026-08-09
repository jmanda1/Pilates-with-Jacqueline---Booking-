import React, { useState, useEffect, useCallback } from "react";
import { loadFromSupabase, syncToSupabase } from "./storage.js";

const FONT_IMPORT = `
@import url('https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,500;0,9..144,600;1,9..144,500&family=Outfit:wght@300;400;500;600;700&display=swap');
`;

const STUDIO_NAME = "Pilates with Jacqueline";
const INSTRUCTOR_PASSWORD = "0899";
const STORAGE_KEY = "pilates-with-jacqueline-v3";

const CLASS_TYPES = ["Reformer Flow", "Mat Pilates", "Other"];
const FORMAT_CONFIG = {
  "Private": { capacity: 1, price: 25 },
  "Semi-Private": { capacity: 3, price: 25 },
  "Group": { capacity: 10, price: 20 },
};

function uid() {
  return Math.random().toString(36).slice(2, 9);
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDaysStr(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function seedClasses() {
  const t = todayStr();
  return [
    { id: uid(), date: t, time: "09:00", classType: "Reformer Flow", customName: "", format: "Group", capacity: 10, price: 20, seriesId: null },
    { id: uid(), date: t, time: "17:30", classType: "Mat Pilates", customName: "", format: "Semi-Private", capacity: 3, price: 25, seriesId: null },
    { id: uid(), date: addDaysStr(t, 2), time: "08:30", classType: "Reformer Flow", customName: "", format: "Private", capacity: 1, price: 25, seriesId: null },
    { id: uid(), date: addDaysStr(t, 4), time: "18:00", classType: "Other", customName: "Barre Sculpt", format: "Custom", capacity: 6, price: 22, seriesId: null },
  ];
}

function loadState() {
  return { classes: seedClasses(), bookings: {}, notifications: [] };
}

function normalizePhone(p) {
  return (p || "").replace(/\D/g, "");
}
function normalizeName(n) {
  return (n || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// Shared logic: cancel (client-initiated) or release (instructor-initiated) a booking,
// then automatically promote the earliest waitlisted person into the freed spot if one exists,
// and log an in-app notification so the instructor sees what happened.
function cancelOrReleaseBooking(data, classId, bookingId, mode, notifyPrefix) {
  const cls = data.classes.find((c) => c.id === classId);
  const list = data.bookings[classId] || [];
  const target = list.find((b) => b.id === bookingId);
  let updatedList = list.map((b) => {
    if (b.id !== bookingId) return b;
    return mode === "cancel" ? { ...b, status: "cancelled" } : { ...b, released: true };
  });

  let notifications = data.notifications || [];

  if (cls && target && !target.waitlisted) {
    const activeCount = activeBookings(updatedList).length;
    if (activeCount < cls.capacity) {
      const waiting = waitlistBookings(updatedList).sort((a, b) => a.bookedAt - b.bookedAt);
      if (waiting.length > 0) {
        const promoteId = waiting[0].id;
        updatedList = updatedList.map((b) => (b.id === promoteId ? { ...b, waitlisted: false, paid: false } : b));
        notifications = [
          { id: uid(), message: `${notifyPrefix} for ${className(cls)} on ${formatDateNice(cls.date)} at ${to12Hour(cls.time)}. ${waiting[0].name} was automatically moved from the waitlist into the open spot — confirm payment with them.`, ts: Date.now() },
          ...notifications,
        ];
      } else {
        notifications = [
          { id: uid(), message: `${notifyPrefix} for ${className(cls)} on ${formatDateNice(cls.date)} at ${to12Hour(cls.time)}. A spot is open — no one on the waitlist.`, ts: Date.now() },
          ...notifications,
        ];
      }
    }
  }

  return { ...data, bookings: { ...data.bookings, [classId]: updatedList }, notifications };
}

function classDateTime(cls) {
  const [h, m] = cls.time.split(":").map(Number);
  const [y, mo, d] = cls.date.split("-").map(Number);
  return new Date(y, mo - 1, d, h, m, 0, 0);
}

function to12Hour(time24) {
  const [h, m] = time24.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function formatDateNice(dateStr) {
  const [y, mo, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, mo - 1, d);
  return dt.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

function formatDeadlineNice(cls) {
  const dt = classDateTime(cls);
  const deadline = new Date(dt.getTime() - 60 * 60 * 1000);
  const timeStr = deadline.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const dateStr = deadline.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return { deadline, label: `${timeStr} on ${dateStr}` };
}

function confirmationWindowText(cls) {
  const [h] = cls.time.split(":").map(Number);
  if (h >= 8 && h < 12) return "the night before your class";
  return "the morning of your class";
}

function className(cls) {
  return cls.classType === "Other" ? (cls.customName || "Class") : cls.classType;
}

function isReformerRelated(cls) {
  return cls.classType === "Reformer Flow" || (cls.classType === "Other" && /reformer/i.test(cls.customName || ""));
}

function activeBookings(list) {
  return (list || []).filter((b) => !b.released && b.status !== "cancelled" && !b.waitlisted);
}
function waitlistBookings(list) {
  return (list || []).filter((b) => b.waitlisted && b.status !== "cancelled").sort((a, b) => a.bookedAt - b.bookedAt);
}

function getMondayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return dt;
}

export default function PilatesBookingApp() {
  const [view, setView] = useState("client");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: fresh, isEmpty } = await loadFromSupabase();
        if (!cancelled) setData(isEmpty ? loadState() : fresh);
      } catch (e) {
        console.error("Load error", e);
        if (!cancelled) setData(loadState());
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const persist = useCallback(async (next) => {
    const previous = data;
    setData(next);
    try {
      await syncToSupabase(previous, next);
    } catch (e) {
      console.error("Storage error", e);
    }
  }, [data]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3400);
  };

  // NOTE: there is intentionally no automatic "release if unpaid by deadline" logic.
  // Payment status is entirely manual — Jacqueline marks each booking paid/unpaid herself,
  // and a spot only opens up when she clicks "release spot" or the client cancels.

  if (loading || !data) {
    return (
      <div style={{ ...styles.page, alignItems: "center", justifyContent: "center", display: "flex" }}>
        <style>{FONT_IMPORT}</style>
        <div style={{ fontFamily: "Outfit, sans-serif", color: "#8a6b73" }}>loading studio…</div>
      </div>
    );
  }

  return (
    <div style={styles.page}>
      <style>{FONT_IMPORT}</style>
      <TopBar view={view} setView={setView} />
      {view === "client" ? (
        <ClientView data={data} persist={persist} showToast={showToast} />
      ) : (
        <InstructorView data={data} persist={persist} showToast={showToast} />
      )}
      {toast && <Toast message={toast} />}
    </div>
  );
}

function TopBar({ view, setView }) {
  return (
    <div style={styles.topBar}>
      <div style={styles.brandMark}>
        <span style={styles.brandDot} />
        <span style={styles.brandWord}>{STUDIO_NAME}</span>
      </div>
      <div style={styles.toggleWrap}>
        <button onClick={() => setView("client")} style={{ ...styles.toggleBtn, ...(view === "client" ? styles.toggleBtnActive : {}) }}>book</button>
        <button onClick={() => setView("instructor")} style={{ ...styles.toggleBtn, ...(view === "instructor" ? styles.toggleBtnActive : {}) }}>instructor</button>
      </div>
    </div>
  );
}

function Toast({ message }) {
  return <div style={styles.toast}>{message}</div>;
}

// ---------------- CLIENT VIEW ----------------
function ClientView({ data, persist, showToast }) {
  const [tab, setTab] = useState("book");
  return (
    <div style={styles.container}>
      <div style={styles.clientTabs}>
        <button onClick={() => setTab("book")} style={{ ...styles.tabBtn, ...(tab === "book" ? styles.tabBtnActive : {}) }}>book a class</button>
        <button onClick={() => setTab("manage")} style={{ ...styles.tabBtn, ...(tab === "manage" ? styles.tabBtnActive : {}) }}>my bookings</button>
      </div>
      {tab === "book" ? <BookClassPanel data={data} persist={persist} showToast={showToast} /> : <MyBookingsPanel data={data} persist={persist} showToast={showToast} />}
    </div>
  );
}

function BookClassPanel({ data, persist, showToast }) {
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState({ name: "", phone: "", method: "Venmo", pregnant: false, injured: false, firstTime: false, firstReformer: false });

  const today = todayStr();
  const nowMs = Date.now();
  const upcoming = data.classes.filter((c) => classDateTime(c).getTime() > nowMs).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const byDate = {};
  upcoming.forEach((c) => { (byDate[c.date] = byDate[c.date] || []).push(c); });
  const dates = Object.keys(byDate).sort();

  const openBooking = (cls) => {
    setSelected(cls);
    setForm({ name: "", phone: "", method: "Venmo", pregnant: false, injured: false, firstTime: false, firstReformer: false });
  };

  const spotsLeft = (cls) => cls.capacity - activeBookings(data.bookings[cls.id]).length;

  const submit = async (joinWaitlist) => {
    if (!form.name.trim() || !form.phone.trim()) {
      showToast("add your name + number so we can reach you");
      return;
    }
    const booking = {
      id: uid(),
      name: form.name.trim(),
      phone: form.phone.trim(),
      method: form.method,
      paid: !joinWaitlist && form.method === "Cash",
      released: false,
      waitlisted: joinWaitlist,
      status: "active",
      notes: { pregnant: form.pregnant, injured: form.injured, firstTime: form.firstTime, firstReformer: form.firstReformer },
      bookedAt: Date.now(),
    };
    const next = { ...data, bookings: { ...data.bookings, [selected.id]: [...(data.bookings[selected.id] || []), booking] } };
    await persist(next);
    setSelected({ ...selected, _justBooked: booking });
  };

  return (
    <div>
      <header style={styles.hero}>
        <h1 style={styles.heroTitle}>book a class</h1>
        <p style={styles.heroSub}>pay your way — venmo, zelle, or cash at the door.</p>
      </header>

      {dates.length === 0 && <p style={styles.emptyRow}>no classes on the schedule yet — check back soon.</p>}

      {dates.map((date) => (
        <div key={date} style={styles.daySection}>
          <div style={styles.dayHeaderRow}><h2 style={styles.dayHeading}>{formatDateNice(date)}</h2><span style={styles.dayRule} /></div>
          <div style={styles.classList}>
            {byDate[date].map((cls) => {
              const left = spotsLeft(cls);
              const full = left <= 0;
              return (
                <div key={cls.id} style={styles.classCard}>
                  <div style={styles.classCardLeft}>
                    <h3 style={styles.className}>{className(cls)}</h3>
                    {cls.description && <p style={styles.classDescription}>{cls.description}</p>}
                    <p style={styles.classMeta}>{to12Hour(cls.time)} · {cls.format === "Custom" ? "group" : cls.format} · ${cls.price}</p>
                  </div>
                  <div style={styles.classCardRight}>
                    <span style={{ ...styles.spotsPill, ...(full ? styles.spotsPillFull : {}) }}>{full ? "full — waitlist only" : `${left}/${cls.capacity} spots available`}</span>
                    <button onClick={() => openBooking(cls)} style={styles.bookBtn}>{full ? "join waitlist" : "reserve"}</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {selected && (
        <div style={styles.modalOverlay} onClick={() => setSelected(null)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            {selected._justBooked ? (
              <ConfirmedPanel cls={selected} booking={selected._justBooked} onClose={() => setSelected(null)} />
            ) : (
              <BookingForm
                cls={selected}
                form={form}
                setForm={setForm}
                full={spotsLeft(selected) <= 0}
                onSubmit={submit}
                onClose={() => setSelected(null)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function BookingForm({ cls, form, setForm, full, onSubmit, onClose }) {
  const showReformerQ = isReformerRelated(cls);
  return (
    <>
      <p style={styles.eyebrow}>{formatDateNice(cls.date)} · {to12Hour(cls.time)}</p>
      <h3 style={styles.modalTitle}>{className(cls)}</h3>
      {full && <p style={styles.waitlistNote}>this class is full — you can join the waitlist and we'll reach out if a spot opens.</p>}

      <label style={styles.label}>your name</label>
      <input style={styles.input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="first + last" />

      <label style={styles.label}>phone number</label>
      <input style={styles.input} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="so we can reach you" />

      <label style={styles.label}>how you'll pay</label>
      <div style={styles.methodRow}>
        {["Venmo", "Zelle", "Cash"].map((m) => (
          <button key={m} onClick={() => setForm({ ...form, method: m })} style={{ ...styles.methodBtn, ...(form.method === m ? styles.methodBtnActive : {}) }}>{m}</button>
        ))}
      </div>
      {full && <p style={{ ...styles.emptyRow, marginTop: 4 }}>we'll only ask you to actually pay once a spot opens up.</p>}

      <label style={styles.label}>anything jacqueline should know?</label>
      <div style={styles.checkList}>
        <label style={styles.checkRow}><input type="checkbox" checked={form.pregnant} onChange={(e) => setForm({ ...form, pregnant: e.target.checked })} /> pregnant</label>
        <label style={styles.checkRow}><input type="checkbox" checked={form.injured} onChange={(e) => setForm({ ...form, injured: e.target.checked })} /> injured / working around something</label>
        <label style={styles.checkRow}><input type="checkbox" checked={form.firstTime} onChange={(e) => setForm({ ...form, firstTime: e.target.checked })} /> first time doing pilates ever</label>
        {showReformerQ && (
          <label style={styles.checkRow}><input type="checkbox" checked={form.firstReformer} onChange={(e) => setForm({ ...form, firstReformer: e.target.checked })} /> first time on a reformer</label>
        )}
      </div>

      <button style={styles.confirmBtn} onClick={() => onSubmit(full)}>{full ? "join waitlist" : "reserve my spot"}</button>
      <button style={styles.cancelLink} onClick={onClose}>never mind</button>
    </>
  );
}

function ConfirmedPanel({ cls, booking, onClose }) {
  const { label: deadlineLabel } = formatDeadlineNice(cls);
  const confirmWindow = confirmationWindowText(cls);

  if (booking.waitlisted) {
    return (
      <div>
        <p style={styles.eyebrow}>{formatDateNice(cls.date)} · {to12Hour(cls.time)}</p>
        <h3 style={styles.modalTitle}>{className(cls)}</h3>
        <div style={styles.statusBlockPending}>
          <p style={styles.statusHeadPending}>you're on the waitlist</p>
          <p style={styles.statusBody}>if a spot opens up, jacqueline will reach out to confirm with you directly.</p>
        </div>
        <button style={styles.confirmBtn} onClick={onClose}>done</button>
      </div>
    );
  }

  return (
    <div>
      <p style={styles.eyebrow}>{formatDateNice(cls.date)} · {to12Hour(cls.time)}</p>
      <h3 style={styles.modalTitle}>{className(cls)}</h3>
      {booking.paid ? (
        <div style={styles.statusBlockGood}>
          <p style={styles.statusHeadGood}>thank you — you're booked ✓</p>
          <p style={styles.statusBody}>pay at the door. you'll get a text to confirm {confirmWindow}.</p>
        </div>
      ) : (
        <div style={styles.statusBlockPending}>
          <p style={styles.statusHeadPending}>thank you for booking!</p>
          <p style={styles.statusBody}>
            you'll get a text to confirm {confirmWindow}. please send your {booking.method} payment by <strong>{deadlineLabel}</strong> — exactly 1 hour before class. if payment isn't received by then, your spot will be released and you won't be able to attend.
          </p>
        </div>
      )}
      <button style={styles.confirmBtn} onClick={onClose}>done</button>
    </div>
  );
}

function MyBookingsPanel({ data, persist, showToast }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [searched, setSearched] = useState(false);

  const today = todayStr();
  const results = [];
  if (searched && phone.trim() && name.trim()) {
    const qPhone = normalizePhone(phone);
    const qName = normalizeName(name);
    data.classes.forEach((cls) => {
      if (cls.date < today) return;
      (data.bookings[cls.id] || []).forEach((b) => {
        if (normalizePhone(b.phone) === qPhone && normalizeName(b.name) === qName && b.status !== "cancelled") {
          results.push({ cls, booking: b });
        }
      });
    });
    results.sort((a, b) => (a.cls.date + a.cls.time).localeCompare(b.cls.date + b.cls.time));
  }

  const cancelBooking = async (classId, bookingId) => {
    const next = cancelOrReleaseBooking(data, classId, bookingId, "cancel", "A client cancelled their booking");
    await persist(next);
    showToast("your booking was cancelled and the spot has been released");
  };

  return (
    <div>
      <header style={styles.hero}>
        <h1 style={styles.heroTitle}>my bookings</h1>
        <p style={styles.heroSub}>enter the name and phone number you booked with to view or cancel. capitalization and dashes don't matter.</p>
      </header>
      <label style={styles.label}>name</label>
      <input style={styles.input} value={name} onChange={(e) => { setName(e.target.value); setSearched(false); }} placeholder="the name you booked under" />
      <label style={styles.label}>phone number</label>
      <div style={{ display: "flex", gap: 8 }}>
        <input style={styles.input} value={phone} onChange={(e) => { setPhone(e.target.value); setSearched(false); }} placeholder="phone number" />
        <button style={{ ...styles.bookBtn, padding: "0 20px" }} onClick={() => setSearched(true)}>find</button>
      </div>

      {searched && results.length === 0 && <p style={{ ...styles.emptyRow, marginTop: 16 }}>no upcoming bookings found — double check the name and number you booked with.</p>}

      {searched && results.length > 0 && <p style={{ ...styles.emptyRow, marginTop: 16, fontStyle: "normal" }}>you have {results.length} upcoming booking{results.length === 1 ? "" : "s"} — select one to cancel:</p>}

      <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
        {results.map(({ cls, booking }) => (
          <div key={booking.id} style={styles.classCard}>
            <div style={styles.classCardLeft}>
              <h3 style={styles.className}>{className(cls)}</h3>
              <p style={styles.classMeta}>{formatDateNice(cls.date)} · {to12Hour(cls.time)}</p>
              <p style={styles.classMeta}>{booking.waitlisted ? "waitlisted" : booking.paid ? "paid" : "unpaid"}</p>
            </div>
            <button style={styles.smallBtnWarn} onClick={() => cancelBooking(cls.id, booking.id)}>cancel this class</button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- INSTRUCTOR VIEW ----------------
function InstructorView({ data, persist, showToast }) {
  const [unlocked, setUnlocked] = useState(false);
  const [pwInput, setPwInput] = useState("");
  const [pwError, setPwError] = useState(false);

  const tryUnlock = () => {
    if (pwInput === INSTRUCTOR_PASSWORD) { setUnlocked(true); setPwError(false); }
    else setPwError(true);
  };

  if (!unlocked) {
    return (
      <div style={styles.container}>
        <div style={styles.gateWrap}>
          <p style={styles.eyebrow}>instructor only</p>
          <h1 style={styles.heroTitle}>enter password</h1>
          <input type="password" style={{ ...styles.input, marginTop: 18 }} value={pwInput}
            onChange={(e) => { setPwInput(e.target.value); setPwError(false); }}
            onKeyDown={(e) => e.key === "Enter" && tryUnlock()} placeholder="password" autoFocus />
          {pwError && <p style={styles.pwError}>that's not it — try again</p>}
          <button style={styles.confirmBtn} onClick={tryUnlock}>unlock dashboard</button>
        </div>
      </div>
    );
  }
  return <InstructorDashboard data={data} persist={persist} showToast={showToast} />;
}

const emptyNewClass = () => ({ date: todayStr(), time: "09:00", classType: "Reformer Flow", customName: "", description: "", format: "Group", capacity: 10, price: 20, recurring: false, weeks: 4 });

function InstructorDashboard({ data, persist, showToast }) {
  const [tab, setTab] = useState("schedule");
  const [newClass, setNewClass] = useState(emptyNewClass());
  const [editingClass, setEditingClass] = useState(null);
  const [editChoice, setEditChoice] = useState(null); // pending edit awaiting all/one choice
  const [historyQuery, setHistoryQuery] = useState("");

  const today = todayStr();
  const upcoming = data.classes.filter((c) => c.date >= today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const past = data.classes.filter((c) => c.date < today).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));

  const byDate = {};
  upcoming.forEach((c) => { (byDate[c.date] = byDate[c.date] || []).push(c); });
  const dates = Object.keys(byDate).sort();

  const togglePaid = async (classId, bookingId) => {
    const next = { ...data, bookings: { ...data.bookings, [classId]: data.bookings[classId].map((b) => b.id === bookingId ? { ...b, paid: !b.paid, released: false } : b) } };
    await persist(next);
    showToast("updated ✓");
  };

  const releaseSpot = async (classId, bookingId) => {
    const next = cancelOrReleaseBooking(data, classId, bookingId, "release", "You released a spot");
    await persist(next);
    showToast("spot released — class cancelled for that booking");
  };

  const promoteWaitlist = async (classId, bookingId) => {
    const next = { ...data, bookings: { ...data.bookings, [classId]: data.bookings[classId].map((b) => b.id === bookingId ? { ...b, waitlisted: false, paid: false } : b) } };
    await persist(next);
    showToast("moved off waitlist — remember to confirm payment with them");
  };

  const dismissNotification = async (notifId) => {
    await persist({ ...data, notifications: (data.notifications || []).filter((n) => n.id !== notifId) });
  };

  const removeClass = async (classId) => {
    const nextClasses = data.classes.filter((c) => c.id !== classId);
    const nextBookings = { ...data.bookings };
    delete nextBookings[classId];
    await persist({ ...data, classes: nextClasses, bookings: nextBookings });
    showToast("class removed");
  };

  const buildClassObj = (nc, seriesId, date) => {
    const isOther = nc.classType === "Other";
    const cfg = isOther ? { capacity: Number(nc.capacity) || 1, price: Number(nc.price) || 0 } : { capacity: Number(nc.capacity), price: Number(nc.price) };
    return {
      id: uid(),
      date,
      time: nc.time,
      classType: nc.classType,
      customName: isOther ? nc.customName : "",
      description: nc.description || "",
      format: isOther ? "Custom" : nc.format,
      capacity: cfg.capacity,
      price: cfg.price,
      seriesId: seriesId || null,
    };
  };

  const addClass = async () => {
    if (newClass.classType === "Other" && !newClass.customName.trim()) {
      showToast("give your custom class a name");
      return;
    }
    let toAdd = [];
    if (newClass.recurring) {
      const seriesId = uid();
      for (let i = 0; i < Number(newClass.weeks || 1); i++) {
        toAdd.push(buildClassObj(newClass, seriesId, addDaysStr(newClass.date, i * 7)));
      }
    } else {
      toAdd.push(buildClassObj(newClass, null, newClass.date));
    }
    await persist({ ...data, classes: [...data.classes, ...toAdd] });
    showToast(newClass.recurring ? `${toAdd.length} classes added to schedule` : "class added to schedule");
    setNewClass(emptyNewClass());
    setTab("schedule");
  };

  const openEdit = (cls) => {
    setEditingClass({
      id: cls.id, seriesId: cls.seriesId, date: cls.date, time: cls.time,
      classType: cls.classType, customName: cls.customName, description: cls.description || "", format: cls.format,
      capacity: cls.capacity, price: cls.price,
    });
  };

  const saveEdit = () => {
    if (editingClass.seriesId) {
      setEditChoice(editingClass);
    } else {
      applyEdit(editingClass, "one");
    }
  };

  const applyEdit = async (ec, scope) => {
    let nextClasses;
    if (scope === "all") {
      nextClasses = data.classes.map((c) => {
        if (c.seriesId === ec.seriesId && c.date >= ec.date) {
          return { ...c, time: ec.time, classType: ec.classType, customName: ec.customName, description: ec.description || "", format: ec.format, capacity: Number(ec.capacity), price: Number(ec.price) };
        }
        return c;
      });
    } else {
      nextClasses = data.classes.map((c) => c.id === ec.id ? { ...c, date: ec.date, time: ec.time, classType: ec.classType, customName: ec.customName, description: ec.description || "", format: ec.format, capacity: Number(ec.capacity), price: Number(ec.price) } : c);
    }
    await persist({ ...data, classes: nextClasses });
    showToast("class updated");
    setEditingClass(null);
    setEditChoice(null);
  };

  const totalUnpaid = Object.values(data.bookings).flat().filter((b) => !b.paid && !b.released && b.status !== "cancelled" && !b.waitlisted).length;

  // revenue calc
  const allBookingsFlat = [];
  data.classes.forEach((cls) => {
    (data.bookings[cls.id] || []).forEach((b) => {
      if (b.paid && !b.released && b.status !== "cancelled" && !b.waitlisted) allBookingsFlat.push({ cls, b });
    });
  });
  const todayRevenue = allBookingsFlat.filter((x) => x.cls.date === today).reduce((s, x) => s + x.cls.price, 0);
  const monday = getMondayOfWeek(today);
  const mondayStr = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(monday.getDate()).padStart(2, "0")}`;
  const sundayStr = addDaysStr(mondayStr, 6);
  const weekRevenue = allBookingsFlat.filter((x) => x.cls.date >= mondayStr && x.cls.date <= sundayStr).reduce((s, x) => s + x.cls.price, 0);
  const allTimeRevenue = allBookingsFlat.reduce((s, x) => s + x.cls.price, 0);

  // client history search
  const historyResults = [];
  if (historyQuery.trim()) {
    const q = historyQuery.trim().toLowerCase();
    const qDigits = historyQuery.replace(/\D/g, "");
    data.classes.forEach((cls) => {
      (data.bookings[cls.id] || []).forEach((b) => {
        const nameMatch = b.name.toLowerCase().includes(q);
        const phoneMatch = qDigits && b.phone.replace(/\D/g, "").includes(qDigits);
        if (nameMatch || phoneMatch) historyResults.push({ cls, b });
      });
    });
    historyResults.sort((a, b) => (b.cls.date + b.cls.time).localeCompare(a.cls.date + a.cls.time));
  }

  return (
    <div style={styles.container}>
      <header style={styles.hero}>
        <h1 style={styles.heroTitle}>your studio</h1>
        <p style={styles.heroSub}>{totalUnpaid > 0 ? `${totalUnpaid} booking${totalUnpaid === 1 ? "" : "s"} waiting on payment.` : "all caught up on payments."}</p>
      </header>

      {(data.notifications || []).length > 0 && (
        <div style={styles.notifStack}>
          {data.notifications.map((n) => (
            <div key={n.id} style={styles.notifCard}>
              <p style={styles.notifText}>{n.message}</p>
              <button style={styles.notifDismiss} onClick={() => dismissNotification(n.id)}>dismiss</button>
            </div>
          ))}
        </div>
      )}

      <div style={styles.instructorTabs}>
        <button onClick={() => setTab("schedule")} style={{ ...styles.tabBtn, ...(tab === "schedule" ? styles.tabBtnActive : {}) }}>schedule</button>
        <button onClick={() => setTab("add")} style={{ ...styles.tabBtn, ...(tab === "add" ? styles.tabBtnActive : {}) }}>add a class</button>
        <button onClick={() => setTab("history")} style={{ ...styles.tabBtn, ...(tab === "history" ? styles.tabBtnActive : {}) }}>past classes</button>
        <button onClick={() => setTab("revenue")} style={{ ...styles.tabBtn, ...(tab === "revenue" ? styles.tabBtnActive : {}) }}>revenue</button>
        <button onClick={() => setTab("clients")} style={{ ...styles.tabBtn, ...(tab === "clients" ? styles.tabBtnActive : {}) }}>client history</button>
      </div>

      {tab === "add" && (
        <div style={styles.addForm}>
          <label style={styles.label}>date</label>
          <input type="date" min={today} style={styles.input} value={newClass.date} onChange={(e) => setNewClass({ ...newClass, date: e.target.value })} />

          <label style={styles.label}>time</label>
          <input type="time" style={styles.input} value={newClass.time} onChange={(e) => setNewClass({ ...newClass, time: e.target.value })} />

          <label style={styles.label}>class type</label>
          <div style={styles.methodRow}>
            {CLASS_TYPES.map((t) => (
              <button key={t} onClick={() => setNewClass({ ...newClass, classType: t, ...(t !== "Other" ? FORMAT_CONFIG[newClass.format] : {}) })} style={{ ...styles.methodBtn, ...(newClass.classType === t ? styles.methodBtnActive : {}) }}>{t}</button>
            ))}
          </div>

          {newClass.classType === "Other" ? (
            <>
              <label style={styles.label}>class name</label>
              <input style={styles.input} value={newClass.customName} onChange={(e) => setNewClass({ ...newClass, customName: e.target.value })} placeholder="e.g. Barre Sculpt" />
              <label style={styles.label}>max participants</label>
              <input type="number" min="1" style={styles.input} value={newClass.capacity} onChange={(e) => setNewClass({ ...newClass, capacity: e.target.value })} />
              <label style={styles.label}>price per person ($)</label>
              <input type="number" min="0" style={styles.input} value={newClass.price} onChange={(e) => setNewClass({ ...newClass, price: e.target.value })} />
            </>
          ) : (
            <>
              <label style={styles.label}>format</label>
              <div style={styles.methodRow}>
                {Object.keys(FORMAT_CONFIG).map((f) => (
                  <button key={f} onClick={() => setNewClass({ ...newClass, format: f, capacity: FORMAT_CONFIG[f].capacity, price: FORMAT_CONFIG[f].price })} style={{ ...styles.methodBtn, ...(newClass.format === f ? styles.methodBtnActive : {}) }}>{f}</button>
                ))}
              </div>
              <label style={styles.label}>max participants</label>
              <input type="number" min="1" style={styles.input} value={newClass.capacity} onChange={(e) => setNewClass({ ...newClass, capacity: e.target.value })} />
              <label style={styles.label}>price per person ($) — override if needed</label>
              <input type="number" min="0" style={styles.input} value={newClass.price} onChange={(e) => setNewClass({ ...newClass, price: e.target.value })} />
            </>
          )}

          <label style={styles.label}>description (optional)</label>
          <input style={styles.input} value={newClass.description} onChange={(e) => setNewClass({ ...newClass, description: e.target.value })} placeholder="e.g. beginners only" />

          <label style={styles.checkRow}>
            <input type="checkbox" checked={newClass.recurring} onChange={(e) => setNewClass({ ...newClass, recurring: e.target.checked })} />
            repeat weekly
          </label>
          {newClass.recurring && (
            <>
              <label style={styles.label}>for how many weeks (including this one)</label>
              <input type="number" min="1" max="52" style={styles.input} value={newClass.weeks} onChange={(e) => setNewClass({ ...newClass, weeks: e.target.value })} />
            </>
          )}

          <button style={styles.confirmBtn} onClick={addClass}>add to schedule</button>
        </div>
      )}

      {tab === "schedule" && (
        <>
          {dates.length === 0 && <p style={styles.emptyRow}>nothing on the schedule yet — add a class to get started.</p>}
          {dates.map((date) => (
            <div key={date} style={styles.daySection}>
              <div style={styles.dayHeaderRow}><h2 style={styles.dayHeading}>{formatDateNice(date)}</h2><span style={styles.dayRule} /></div>
              {byDate[date].map((cls) => {
                const list = data.bookings[cls.id] || [];
                const active = activeBookings(list);
                const waitlist = waitlistBookings(list);
                return (
                  <div key={cls.id} style={styles.instructorCard}>
                    <div style={styles.instructorCardHead}>
                      <div>
                        <p style={styles.classDay}>{to12Hour(cls.time)} · {cls.format === "Custom" ? "custom" : cls.format}{cls.seriesId ? " · recurring" : ""}</p>
                        <h3 style={styles.className}>{className(cls)}</h3>
                        {cls.description && <p style={styles.classDescription}>{cls.description}</p>}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={styles.capacityPill}>{cls.capacity - active.length}/{cls.capacity} available</span>
                        <button style={styles.smallBtn} onClick={() => openEdit(cls)}>edit</button>
                        <button style={styles.smallBtnWarn} onClick={() => removeClass(cls.id)}>remove</button>
                      </div>
                    </div>

                    {list.length === 0 ? (
                      <p style={styles.emptyRow}>no bookings yet</p>
                    ) : (
                      <div style={styles.bookingTable}>
                        {list.filter((b) => b.status !== "cancelled" && !b.waitlisted && !b.released).map((b) => (
                          <BookingRow key={b.id} b={b} onTogglePaid={() => togglePaid(cls.id, b.id)} onRelease={() => releaseSpot(cls.id, b.id)} />
                        ))}
                        {list.filter((b) => b.status === "cancelled").map((b) => (
                          <div key={b.id} style={{ ...styles.bookingRow, opacity: 0.5 }}>
                            <div style={styles.bookingInfo}><p style={styles.bookingName}>{b.name}</p><p style={styles.bookingMeta}>cancelled by client</p></div>
                          </div>
                        ))}
                        {waitlist.length > 0 && (
                          <div style={styles.waitlistBlock}>
                            <p style={styles.waitlistLabel}>waitlist ({waitlist.length})</p>
                            {waitlist.map((b) => (
                              <div key={b.id} style={styles.bookingRow}>
                                <div style={styles.bookingInfo}><p style={styles.bookingName}>{b.name}</p><p style={styles.bookingMeta}>{b.phone}</p></div>
                                {active.length < cls.capacity && (
                                  <button style={styles.smallBtn} onClick={() => promoteWaitlist(cls.id, b.id)}>move to booked</button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </>
      )}

      {tab === "history" && (
        <>
          {past.length === 0 && <p style={styles.emptyRow}>no past classes yet.</p>}
          {past.map((cls) => {
            const list = data.bookings[cls.id] || [];
            const active = activeBookings(list);
            return (
              <div key={cls.id} style={styles.instructorCard}>
                <div style={styles.instructorCardHead}>
                  <div>
                    <p style={styles.classDay}>{formatDateNice(cls.date)} · {to12Hour(cls.time)} · {cls.format === "Custom" ? "custom" : cls.format}</p>
                    <h3 style={styles.className}>{className(cls)}</h3>
                  </div>
                  <span style={styles.capacityPill}>{cls.capacity - active.length}/{cls.capacity} available</span>
                </div>
                {list.length === 0 ? <p style={styles.emptyRow}>no bookings</p> : (
                  <div style={styles.bookingTable}>
                    {list.map((b) => (
                      <div key={b.id} style={styles.bookingRow}>
                        <div style={styles.bookingInfo}><p style={styles.bookingName}>{b.name}</p><p style={styles.bookingMeta}>{b.phone}</p></div>
                        {b.status === "cancelled" ? <span style={styles.tagReleased}>cancelled</span> : b.waitlisted ? <span style={styles.tagUnpaid}>waitlisted</span> : b.released ? <span style={styles.tagReleased}>released</span> : b.paid ? <span style={styles.tagPaid}>paid</span> : <span style={styles.tagUnpaid}>unpaid</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}

      {tab === "revenue" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={styles.revenueCard}><p style={styles.revenueLabel}>today</p><p style={styles.revenueAmount}>${todayRevenue}</p></div>
          <div style={styles.revenueCard}><p style={styles.revenueLabel}>this week (mon–sun)</p><p style={styles.revenueAmount}>${weekRevenue}</p></div>
          <div style={styles.revenueCard}><p style={styles.revenueLabel}>all time</p><p style={styles.revenueAmount}>${allTimeRevenue}</p></div>
          <p style={{ ...styles.emptyRow, marginTop: 4 }}>totals only include bookings marked paid.</p>
        </div>
      )}

      {tab === "clients" && (
        <div>
          <label style={styles.label}>search by name or phone</label>
          <input style={styles.input} value={historyQuery} onChange={(e) => setHistoryQuery(e.target.value)} placeholder="e.g. sarah or 555-1234" />
          <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 8 }}>
            {historyQuery.trim() && historyResults.length === 0 && <p style={styles.emptyRow}>no matches found.</p>}
            {historyResults.map(({ cls, b }) => (
              <div key={b.id} style={styles.bookingRow}>
                <div style={styles.bookingInfo}>
                  <p style={styles.bookingName}>{b.name} <span style={{ fontWeight: 400, color: "#8a6b73" }}>· {b.phone}</span></p>
                  <p style={styles.bookingMeta}>{formatDateNice(cls.date)} · {className(cls)}</p>
                  {(b.notes?.pregnant || b.notes?.injured || b.notes?.firstTime || b.notes?.firstReformer) && (
                    <p style={styles.bookingMeta}>
                      {[b.notes.pregnant && "pregnant", b.notes.injured && "injured", b.notes.firstTime && "first time ever", b.notes.firstReformer && "first reformer"].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
                {b.status === "cancelled" ? <span style={styles.tagReleased}>cancelled</span> : b.waitlisted ? <span style={styles.tagUnpaid}>waitlisted</span> : b.released ? <span style={styles.tagReleased}>released</span> : b.paid ? <span style={styles.tagPaid}>paid</span> : <span style={styles.tagUnpaid}>unpaid</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {editingClass && !editChoice && (
        <div style={styles.modalOverlay} onClick={() => setEditingClass(null)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={styles.modalTitle}>edit class</h3>
            <label style={styles.label}>date</label>
            <input type="date" style={styles.input} value={editingClass.date} onChange={(e) => setEditingClass({ ...editingClass, date: e.target.value })} />
            <label style={styles.label}>time</label>
            <input type="time" style={styles.input} value={editingClass.time} onChange={(e) => setEditingClass({ ...editingClass, time: e.target.value })} />
            {editingClass.classType === "Other" ? (
              <>
                <label style={styles.label}>class name</label>
                <input style={styles.input} value={editingClass.customName} onChange={(e) => setEditingClass({ ...editingClass, customName: e.target.value })} />
              </>
            ) : (
              <>
                <label style={styles.label}>format</label>
                <div style={styles.methodRow}>
                  {Object.keys(FORMAT_CONFIG).map((f) => (
                    <button key={f} onClick={() => setEditingClass({ ...editingClass, format: f })} style={{ ...styles.methodBtn, ...(editingClass.format === f ? styles.methodBtnActive : {}) }}>{f}</button>
                  ))}
                </div>
              </>
            )}
            <label style={styles.label}>max participants</label>
            <input type="number" min="1" style={styles.input} value={editingClass.capacity} onChange={(e) => setEditingClass({ ...editingClass, capacity: e.target.value })} />
            <label style={styles.label}>price per person ($)</label>
            <input type="number" min="0" style={styles.input} value={editingClass.price} onChange={(e) => setEditingClass({ ...editingClass, price: e.target.value })} />
            <label style={styles.label}>description (optional)</label>
            <input style={styles.input} value={editingClass.description} onChange={(e) => setEditingClass({ ...editingClass, description: e.target.value })} placeholder="e.g. beginners only" />
            <button style={styles.confirmBtn} onClick={saveEdit}>save changes</button>
            <button style={styles.cancelLink} onClick={() => setEditingClass(null)}>cancel</button>
          </div>
        </div>
      )}

      {editChoice && (
        <div style={styles.modalOverlay} onClick={() => setEditChoice(null)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={styles.modalTitle}>apply changes to…</h3>
            <p style={styles.statusBody}>this class is part of a recurring series. should these changes apply to just this class, or this and every future class in the series?</p>
            <button style={styles.confirmBtn} onClick={() => applyEdit(editChoice, "all")}>this and all future classes</button>
            <button style={{ ...styles.confirmBtn, background: "#3E2A2F", marginTop: 10 }} onClick={() => applyEdit(editChoice, "one")}>just this class</button>
            <button style={styles.cancelLink} onClick={() => setEditChoice(null)}>cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function BookingRow({ b, onTogglePaid, onRelease }) {
  const notes = [b.notes?.pregnant && "pregnant", b.notes?.injured && "injured", b.notes?.firstTime && "first time ever", b.notes?.firstReformer && "first reformer"].filter(Boolean);
  return (
    <div style={styles.bookingRow}>
      <div style={styles.bookingInfo}>
        <p style={styles.bookingName}>{b.name}</p>
        <p style={styles.bookingMeta}>{b.phone}{b.method ? ` · ${b.method}` : " · payment method not set yet"}</p>
        {notes.length > 0 && <p style={styles.notesTag}>{notes.join(" · ")}</p>}
      </div>
      <div style={styles.bookingActions}>
        {b.released ? <span style={styles.tagReleased}>released</span> : b.paid ? <span style={styles.tagPaid}>paid</span> : <span style={styles.tagUnpaid}>unpaid</span>}
        {!b.released && <button style={styles.smallBtn} onClick={onTogglePaid}>{b.paid ? "mark unpaid" : "mark paid"}</button>}
        {!b.released && <button style={styles.smallBtnWarn} onClick={onRelease}>release spot</button>}
      </div>
    </div>
  );
}

// ---------------- styles ----------------
const styles = {
  page: { minHeight: "100vh", background: "linear-gradient(180deg, #FBF1EF 0%, #F7E6E8 100%)", fontFamily: "'Outfit', sans-serif", color: "#3E2A2F" },
  topBar: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px", position: "sticky", top: 0, zIndex: 20, background: "rgba(251,241,239,0.9)", backdropFilter: "blur(8px)", borderBottom: "1px solid rgba(62,42,47,0.08)" },
  brandMark: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
  brandDot: { width: 8, height: 8, borderRadius: "50%", background: "#C97B8E", display: "inline-block", flexShrink: 0 },
  brandWord: { fontFamily: "'Fraunces', serif", fontStyle: "italic", fontSize: 16, fontWeight: 500, letterSpacing: "-0.01em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  toggleWrap: { display: "flex", gap: 6, background: "#F1DBDD", padding: 4, borderRadius: 999, flexShrink: 0 },
  toggleBtn: { border: "none", background: "transparent", padding: "8px 14px", borderRadius: 999, fontFamily: "'Outfit', sans-serif", fontSize: 12.5, fontWeight: 500, color: "#8a6b73", cursor: "pointer" },
  toggleBtnActive: { background: "#3E2A2F", color: "#FBF1EF" },
  container: { maxWidth: 560, margin: "0 auto", padding: "36px 20px 80px" },
  clientTabs: { display: "flex", gap: 8, marginBottom: 24 },
  hero: { marginBottom: 28 },
  eyebrow: { fontSize: 11.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "#B8697D", fontWeight: 600, margin: "0 0 10px" },
  heroTitle: { fontFamily: "'Fraunces', serif", fontWeight: 500, fontSize: 30, lineHeight: 1.1, margin: "0 0 10px", color: "#2E1F23" },
  heroSub: { fontSize: 14.5, lineHeight: 1.5, color: "#6b4e55", margin: 0 },
  daySection: { marginBottom: 26 },
  dayHeaderRow: { display: "flex", alignItems: "center", gap: 12, margin: "0 0 12px" },
  dayHeading: { fontFamily: "'Fraunces', serif", fontStyle: "italic", fontSize: 17, fontWeight: 500, color: "#B8697D", margin: 0, whiteSpace: "nowrap" },
  dayRule: { flex: 1, height: 1, background: "rgba(184,105,141,0.25)" },
  classList: { display: "flex", flexDirection: "column", gap: 10 },
  classCard: { display: "flex", justifyContent: "space-between", alignItems: "center", background: "#FFFCFB", border: "1px solid rgba(62,42,47,0.08)", borderRadius: 18, padding: "16px 18px", boxShadow: "0 2px 14px rgba(201,123,142,0.08)" },
  classCardLeft: {},
  classDay: { fontSize: 11.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "#B8697D", margin: "0 0 4px", fontWeight: 600 },
  className: { fontFamily: "'Fraunces', serif", fontSize: 18, fontWeight: 500, margin: "0 0 4px", color: "#2E1F23" },
  classMeta: { fontSize: 13, color: "#8a6b73", margin: 0 },
  classDescription: { fontSize: 12.5, color: "#B8697D", fontStyle: "italic", margin: "0 0 4px" },
  classCardRight: { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 },
  spotsPill: { fontSize: 11, fontWeight: 600, color: "#7C9473", background: "#E6EEE1", padding: "4px 10px", borderRadius: 999 },
  spotsPillFull: { color: "#B8697D", background: "#F1DBDD" },
  bookBtn: { border: "none", background: "#3E2A2F", color: "#FBF1EF", padding: "9px 18px", borderRadius: 999, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  modalOverlay: { position: "fixed", inset: 0, background: "rgba(46,31,35,0.35)", display: "flex", alignItems: "flex-end", justifyContent: "center", zIndex: 50 },
  modal: { background: "#FFFCFB", width: "100%", maxWidth: 480, borderRadius: "24px 24px 0 0", padding: "28px 24px 32px", boxShadow: "0 -8px 30px rgba(62,42,47,0.15)", maxHeight: "85vh", overflowY: "auto", boxSizing: "border-box" },
  modalTitle: { fontFamily: "'Fraunces', serif", fontSize: 22, fontWeight: 500, margin: "0 0 14px", color: "#2E1F23" },
  waitlistNote: { fontSize: 13, color: "#A67A2E", background: "#FBEBD1", padding: "10px 12px", borderRadius: 10, margin: "0 0 8px" },
  label: { display: "block", fontSize: 11.5, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "#8a6b73", margin: "14px 0 6px" },
  input: { width: "100%", border: "1px solid rgba(62,42,47,0.15)", background: "#FBF1EF", borderRadius: 12, padding: "12px 14px", fontSize: 15, fontFamily: "'Outfit', sans-serif", color: "#2E1F23", boxSizing: "border-box", outline: "none" },
  methodRow: { display: "flex", gap: 8, flexWrap: "wrap" },
  methodBtn: { flex: "1 0 auto", border: "1px solid rgba(62,42,47,0.15)", background: "#FBF1EF", padding: "10px 14px", borderRadius: 12, fontSize: 13.5, fontWeight: 500, color: "#6b4e55", cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  methodBtnActive: { background: "#3E2A2F", color: "#FBF1EF", borderColor: "#3E2A2F" },
  checkList: { display: "flex", flexDirection: "column", gap: 8, marginTop: 6 },
  checkRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, color: "#3E2A2F", marginTop: 10 },
  confirmBtn: { width: "100%", border: "none", background: "#C97B8E", color: "#FFFCFB", padding: "14px 0", borderRadius: 999, fontSize: 15, fontWeight: 600, marginTop: 22, cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  cancelLink: { display: "block", width: "100%", textAlign: "center", background: "none", border: "none", color: "#8a6b73", fontSize: 13, marginTop: 12, cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  statusBlockGood: { background: "#E6EEE1", borderRadius: 14, padding: "16px 16px" },
  statusHeadGood: { color: "#5C7A52", fontWeight: 600, fontSize: 14.5, margin: "0 0 6px" },
  statusBlockPending: { background: "#FBEBD1", borderRadius: 14, padding: "16px 16px" },
  statusHeadPending: { color: "#A67A2E", fontWeight: 600, fontSize: 14.5, margin: "0 0 6px" },
  statusBlockWarn: { background: "#F1DBDD", borderRadius: 14, padding: "16px 16px" },
  statusHeadWarn: { color: "#B8697D", fontWeight: 600, fontSize: 14.5, margin: "0 0 6px" },
  statusBody: { fontSize: 13.5, lineHeight: 1.5, color: "#5c4a4e", margin: 0 },
  gateWrap: { maxWidth: 360, margin: "40px auto 0", textAlign: "left" },
  pwError: { fontSize: 12.5, color: "#B8697D", marginTop: 8 },
  notifStack: { display: "flex", flexDirection: "column", gap: 8, marginBottom: 20 },
  notifCard: { background: "#FBEBD1", border: "1px solid rgba(166,122,46,0.25)", borderRadius: 14, padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 },
  notifText: { fontSize: 13, color: "#6b4e30", margin: 0, lineHeight: 1.4 },
  notifDismiss: { flexShrink: 0, fontSize: 11, fontWeight: 600, border: "1px solid rgba(166,122,46,0.3)", background: "#fff", color: "#A67A2E", padding: "6px 10px", borderRadius: 999, cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  instructorTabs: { display: "flex", gap: 8, marginBottom: 22, flexWrap: "wrap" },
  tabBtn: { border: "1px solid rgba(62,42,47,0.15)", background: "#FFFCFB", padding: "9px 16px", borderRadius: 999, fontSize: 13, fontWeight: 500, color: "#6b4e55", cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  tabBtnActive: { background: "#3E2A2F", color: "#FBF1EF", borderColor: "#3E2A2F" },
  addForm: { background: "#FFFCFB", border: "1px solid rgba(62,42,47,0.08)", borderRadius: 18, padding: "20px" },
  instructorCard: { background: "#FFFCFB", border: "1px solid rgba(62,42,47,0.08)", borderRadius: 18, padding: "16px 18px", boxShadow: "0 2px 14px rgba(201,123,142,0.08)", marginBottom: 10 },
  instructorCardHead: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 10, flexWrap: "wrap" },
  capacityPill: { fontSize: 11.5, fontWeight: 600, color: "#6b4e55", background: "#F1DBDD", padding: "4px 10px", borderRadius: 999 },
  emptyRow: { fontSize: 13, color: "#a98d92", fontStyle: "italic", margin: "6px 0 0" },
  bookingTable: { display: "flex", flexDirection: "column", gap: 8, marginTop: 8 },
  bookingRow: { display: "flex", justifyContent: "space-between", alignItems: "center", background: "#FBF1EF", borderRadius: 12, padding: "10px 14px", flexWrap: "wrap", gap: 8 },
  bookingInfo: {},
  bookingName: { fontSize: 14, fontWeight: 600, margin: 0, color: "#2E1F23" },
  bookingMeta: { fontSize: 12, color: "#8a6b73", margin: "2px 0 0" },
  notesTag: { fontSize: 11.5, color: "#A67A2E", margin: "3px 0 0", fontWeight: 500 },
  bookingActions: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  tagPaid: { fontSize: 11, fontWeight: 700, color: "#5C7A52", background: "#E0EBDA", padding: "4px 9px", borderRadius: 999 },
  tagUnpaid: { fontSize: 11, fontWeight: 700, color: "#A67A2E", background: "#FBEBD1", padding: "4px 9px", borderRadius: 999 },
  tagReleased: { fontSize: 11, fontWeight: 700, color: "#B8697D", background: "#F1DBDD", padding: "4px 9px", borderRadius: 999 },
  smallBtn: { fontSize: 11.5, fontWeight: 600, border: "1px solid rgba(62,42,47,0.15)", background: "#fff", color: "#3E2A2F", padding: "6px 10px", borderRadius: 999, cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  smallBtnWarn: { fontSize: 11.5, fontWeight: 600, border: "1px solid rgba(184,105,125,0.3)", background: "#fff", color: "#B8697D", padding: "6px 10px", borderRadius: 999, cursor: "pointer", fontFamily: "'Outfit', sans-serif" },
  waitlistBlock: { marginTop: 10, paddingTop: 10, borderTop: "1px dashed rgba(184,105,141,0.3)" },
  waitlistLabel: { fontSize: 11.5, fontWeight: 700, color: "#B8697D", textTransform: "uppercase", letterSpacing: "0.06em", margin: "0 0 8px" },
  revenueCard: { background: "#FFFCFB", border: "1px solid rgba(62,42,47,0.08)", borderRadius: 18, padding: "18px 20px", display: "flex", justifyContent: "space-between", alignItems: "center" },
  revenueLabel: { fontSize: 13.5, color: "#6b4e55", margin: 0, fontWeight: 500 },
  revenueAmount: { fontFamily: "'Fraunces', serif", fontSize: 26, color: "#2E1F23", margin: 0, fontWeight: 500 },
  toast: { position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: "#3E2A2F", color: "#FBF1EF", padding: "10px 20px", borderRadius: 999, fontSize: 13, fontFamily: "'Outfit', sans-serif", boxShadow: "0 6px 20px rgba(0,0,0,0.2)", zIndex: 100 },
};
