"use client";

import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Beaker,
  Bell,
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  CreditCard,
  FileHeart,
  FlaskConical,
  Headphones,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Search,
  Settings,
  ShieldCheck,
  Stethoscope,
  UsersRound,
  X,
} from "lucide-react";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { FormEvent, useMemo, useState, useSyncExternalStore } from "react";

const apiBase = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";
const dateFormatter = new Intl.DateTimeFormat("en", {
  weekday: "long",
  month: "long",
  day: "numeric",
});
const getTodayLabel = () => dateFormatter.format(new Date());
const getServerDateLabel = () => "";
const subscribeToDayChange = (callback: () => void) => {
  const now = new Date();
  const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const timer = window.setTimeout(callback, nextDay.getTime() - now.getTime() + 1000);
  return () => window.clearTimeout(timer);
};
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

type Appointment = {
  id: string;
  time: string;
  initials: string;
  name: string;
  detail: string;
  kind: string;
  status: "Confirmed" | "Waiting" | "Checked in" | "Completed" | "Cancelled";
  color: string;
  provider?: string;
};
type ApiAppointment = {
  id: string;
  patientName: string;
  providerName: string;
  startsAt: string;
  status: string;
  reason: string;
};
type PatientOption = { id: string; first_name: string; last_name: string; medical_record_number: string };
type StaffOption = { id: string; first_name: string; last_name: string; role: string; departmentId: string };
type DepartmentOption = { id: string; name: string };

const demoAppointments: Appointment[] = [
  { id: "apt-01", time: "09:00 AM", initials: "AJ", name: "Avery Johnson", detail: "MRN · SYN-0001", kind: "Follow-up", status: "Checked in", color: "mint" },
  { id: "apt-02", time: "09:30 AM", initials: "SM", name: "Sophia Martinez", detail: "MRN · SYN-0002", kind: "Consultation", status: "Confirmed", color: "lavender" },
  { id: "apt-03", time: "10:15 AM", initials: "EW", name: "Ethan Williams", detail: "MRN · SYN-0003", kind: "Cardiology", status: "Waiting", color: "peach" },
  { id: "apt-04", time: "11:00 AM", initials: "OL", name: "Olivia Lee", detail: "MRN · SYN-0004", kind: "Follow-up", status: "Confirmed", color: "blue" },
  { id: "apt-05", time: "11:45 AM", initials: "NC", name: "Noah Chen", detail: "MRN · SYN-0005", kind: "Consultation", status: "Confirmed", color: "rose" },
];
const roleNavigation: Record<string, string[]> = {
  patient: ["Appointments", "Lab results", "Billing"],
  receptionist: ["Overview", "Appointments", "Patients", "Care team"],
  doctor: ["Overview", "Appointments", "Patients", "Care team", "Lab results"],
  nurse: ["Overview", "Appointments", "Patients", "Lab results"],
  lab_technician: ["Lab results"],
  billing_officer: ["Billing"],
  administrator: ["Overview", "Appointments", "Patients", "Care team", "Lab results", "Billing", "Audit log"],
};

const navItems = [
  { label: "Overview", icon: LayoutDashboard, count: "" },
  { label: "Appointments", icon: CalendarDays, count: "12" },
  { label: "Patients", icon: UsersRound, count: "" },
  { label: "Care team", icon: Stethoscope, count: "" },
  { label: "Lab results", icon: FlaskConical, count: "4" },
  { label: "Billing", icon: CreditCard, count: "" },
  { label: "Audit log", icon: ShieldCheck, count: "" },
];

const activities = [
  { icon: CalendarPlus, action: "Appointment confirmed", detail: "Sophia Martinez · Cardiology", time: "8 min ago" },
  { icon: FileHeart, action: "Encounter note updated", detail: "Avery Johnson · Follow-up", time: "24 min ago" },
  { icon: Beaker, action: "Lab result is ready", detail: "Complete blood count · SYN-0004", time: "41 min ago" },
];

const barData = [
  [42, 63], [54, 74], [36, 57], [70, 88], [52, 69], [79, 91], [59, 76],
];

const sectionCopy: Record<string, { heading: string; caption: string }> = {
  Overview: { heading: "Good morning, Dr. Maya", caption: "Here’s what’s happening across your clinic today." },
  Appointments: { heading: "Appointments", caption: "Your clinic schedule and upcoming patient visits." },
  Patients: { heading: "Patient directory", caption: "Synthetic patient records available to your care team." },
  "Care team": { heading: "Care team", caption: "Staff and departments across the hospital." },
  "Lab results": { heading: "Laboratory", caption: "Track incoming orders and recently resulted tests." },
  Billing: { heading: "Billing overview", caption: "Invoice activity for the current reporting period." },
  "Audit log": { heading: "Access activity", caption: "A transparent view of recent clinical workflow events." },
};

export function Dashboard() {
  const todayLabel = useSyncExternalStore(
    subscribeToDayChange,
    getTodayLabel,
    getServerDateLabel,
  );
  const [activeSection, setActiveSection] = useState("Overview");
  const [tab, setTab] = useState("Today");
  const [search, setSearch] = useState("");
  const [showConnect, setShowConnect] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [email, setEmail] = useState("doctor@medicore.test");
  const [password, setPassword] = useState("DemoPass123!");
  const [token, setToken] = useState("");
  const [accountRole, setAccountRole] = useState("");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [appointmentMessage, setAppointmentMessage] = useState("");
  const [appointmentError, setAppointmentError] = useState("");
  const [scheduleDepartment, setScheduleDepartment] = useState("");

  const healthQuery = useQuery({
    queryKey: ["api-health"],
    queryFn: async () => {
      const response = await fetch(apiBase.replace(/\/api\/v1\/?$/, "/health/live"));
      if (!response.ok) throw new Error("API unavailable");
      return response.json() as Promise<{ status: string }>;
    },
    retry: false,
  });

  const appointmentQuery = useQuery({
    queryKey: ["appointments", token],
    enabled: Boolean(token) && ["patient", "receptionist", "doctor", "nurse", "lab_technician", "administrator"].includes(accountRole),
    queryFn: async () => {
      let response = await fetch(`${apiBase}/appointments?limit=25`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: "include",
      });
      if (response.status === 401) {
        const refreshed = await fetch(`${apiBase}/auth/refresh`, { method: "POST", credentials: "include" });
        if (refreshed.ok) {
          const refreshBody = await refreshed.json();
          setToken(refreshBody.data.accessToken as string);
          response = await fetch(`${apiBase}/appointments?limit=25`, {
            headers: { Authorization: `Bearer ${refreshBody.data.accessToken as string}` },
            credentials: "include",
          });
        }
      }
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error?.message ?? "Could not load appointments.");
      }
      return response.json() as Promise<{ data: ApiAppointment[] }>;
    },
  });
  const patientOptions = useQuery({
    queryKey: ["patient-options", token],
    enabled: Boolean(token && showSchedule),
    queryFn: () => getApiData<PatientOption[]>(`${apiBase}/patients`, token),
  });
  const staffOptions = useQuery({
    queryKey: ["staff-options", token],
    enabled: Boolean(token && showSchedule),
    queryFn: () => getApiData<StaffOption[]>(`${apiBase}/staff`, token),
  });
  const departmentOptions = useQuery({
    queryKey: ["department-options", token],
    enabled: Boolean(token && showSchedule),
    queryFn: () => getApiData<DepartmentOption[]>(`${apiBase}/departments`, token),
  });

  const appointmentRows = useMemo<Appointment[]>(() => {
    if (!token) return demoAppointments;
    if (!appointmentQuery.data) return [];
    return appointmentQuery.data.data.map((item, index) => {
      const state: Appointment["status"] =
        item.status === "checked_in" || item.status === "in_progress" ? "Checked in" :
          item.status === "completed" ? "Completed" :
            item.status === "cancelled" ? "Cancelled" : "Confirmed";
      const patientName = item.patientName || "Synthetic patient";
      const initials = patientName.split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase();
      return {
        id: item.id,
        time: new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" }).format(new Date(item.startsAt)),
        initials,
        name: patientName,
        detail: "API · synthetic record",
        kind: item.reason,
        status: state,
        color: ["mint", "lavender", "peach", "blue", "rose"][index % 5] ?? "mint",
        provider: item.providerName,
      };
    });
  }, [appointmentQuery.data, token]);

  const visibleAppointments = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return appointmentRows.filter((item) =>
      !needle || [item.name, item.kind, item.status, item.time].some((value) => value.toLowerCase().includes(needle)),
    );
  }, [appointmentRows, search]);

  const copy = sectionCopy[activeSection] ?? sectionCopy.Overview;
  const visibleNavItems = accountRole
    ? navItems.filter((item) => roleNavigation[accountRole]?.includes(item.label))
    : navItems;
  const canSchedule = !accountRole || ["patient", "receptionist", "administrator"].includes(accountRole);
  const heading = accountRole === "patient" ? "Welcome back, Avery" : copy.heading;

  async function connectAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError("");
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setAuthError("Enter a valid email address and password.");
      return;
    }
    setAuthLoading(true);
    try {
      const response = await fetch(`${apiBase}/auth/login`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? "Sign in failed.");
      setToken(body.data.accessToken as string);
      setAccountRole(body.data.user.role as string);
      setActiveSection(roleNavigation[body.data.user.role as string]?.[0] ?? "Overview");
      setShowConnect(false);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "The API could not be reached.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function signOut() {
    try {
      const response = await fetch(`${apiBase}/auth/logout`, { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("The session could not be revoked. Please try again.");
      setToken("");
      setAccountRole("");
      setActiveSection("Overview");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "The session could not be revoked.");
    }
  }

  async function scheduleAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppointmentMessage("");
    setAppointmentError("");
    if (!token) {
      setAppointmentError("Connect an authenticated API account before creating a real appointment.");
      return;
    }
    const formData = new FormData(event.currentTarget);
    const patientId = String(formData.get("patientId") ?? "");
    const providerId = String(formData.get("providerId") ?? "");
    const rawStartsAt = String(formData.get("startsAt") ?? "");
    const reason = String(formData.get("reason") ?? "");
    const parsed = z.object({
      patientId: z.string().uuid(),
      providerId: z.string().uuid(),
      startsAt: z.string().min(1),
      reason: z.string().trim().min(3).max(160),
    }).safeParse({ patientId, providerId, startsAt: rawStartsAt, reason });
    if (!parsed.success) {
      setAppointmentError("Enter valid patient and provider IDs, a future time, and a reason.");
      return;
    }
    const start = new Date(parsed.data.startsAt);
    if (Number.isNaN(start.getTime()) || start <= new Date()) {
      setAppointmentError("Choose a valid future start time.");
      return;
    }
    const end = new Date(start.getTime() + 30 * 60_000);
    try {
      const response = await fetch(`${apiBase}/appointments`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          patientId: parsed.data.patientId,
          providerId: parsed.data.providerId,
          departmentId: String(formData.get("departmentId") ?? ""),
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          reason: parsed.data.reason,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? "Appointment could not be created.");
      setAppointmentMessage("Appointment booked successfully.");
      setShowSchedule(false);
      await appointmentQuery.refetch();
    } catch (error) {
      setAppointmentError(error instanceof Error ? error.message : "The appointment could not be created.");
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark"><Activity size={21} strokeWidth={2.5} /></div>
          <div className="brand-copy">
            <div className="brand-name">MediCore</div>
            <div className="brand-caption">Care, connected</div>
          </div>
        </div>
        <div className="workspace-label">Workspace</div>
        <nav className="nav-list" aria-label="Hospital workspace">
          {visibleNavItems.map(({ label, icon: Icon, count }) => (
            <button
              className={`nav-item ${activeSection === label ? "active" : ""}`}
              key={label}
              onClick={() => setActiveSection(label)}
              aria-current={activeSection === label ? "page" : undefined}
            >
              <Icon size={16} strokeWidth={1.8} />
              <span>{label}</span>
              {count && <span className="nav-count">{count}</span>}
            </button>
          ))}
        </nav>
        <div className="workspace-label" style={{ marginTop: 27 }}>Preferences</div>
        <button className="nav-item" onClick={() => setActiveSection("Settings")}><Settings size={16} /><span>Settings</span></button>
        <div className="sidebar-spacer" />
        <div className="sidebar-support">
          <div className="support-icon"><Headphones size={17} /></div>
          <div className="support-title">Need a hand?</div>
          <div className="support-copy">Our care operations team is here to help you.</div>
          <button className="support-link" onClick={() => setShowConnect(true)}>Contact support <ArrowRight size={11} /></button>
        </div>
        <div className="profile-row">
          <div className="avatar">MP</div>
          <div className="profile-copy">
            <div className="profile-name">{accountRole === "patient" ? "Avery Johnson" : accountRole ? "MediCore account" : "Dr. Maya Patel"}</div>
            <div className="profile-role">{accountRole ? `Signed in · ${accountRole.replaceAll("_", " ")}` : "Doctor · Cardiology"}</div>
          </div>
          <MoreHorizontal className="profile-more" size={17} />
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><strong>Hospital</strong>&nbsp; / &nbsp;{activeSection}</div>
          <button className="icon-button mobile-menu" aria-label="Open navigation"><Menu size={17} /></button>
          <div className="top-actions">
            <label className="search-box">
              <Search size={14} />
              <input aria-label="Search patients and appointments" placeholder="Search anything..." value={search} onChange={(event) => setSearch(event.target.value)} />
              <span style={{ fontSize: 9 }}>⌘ K</span>
            </label>
            <button className="icon-button" aria-label="Notifications"><Bell size={16} /><span className="notification-dot" /></button>
            {!token ? (
              <button className="connect-button" onClick={() => setShowConnect(true)}><ShieldCheck size={14} /> Connect API</button>
            ) : (
              <button className="connect-button" onClick={() => { void signOut(); }}><ShieldCheck size={14} /> Sign out</button>
            )}
          </div>
        </header>

        <div className="workspace">
          <section className="welcome-row">
            <div>
              <div className="eyebrow">{todayLabel} <span style={{ color: "#b1bac1" }}> · </span> Main campus</div>
              <h1 className="page-title">{heading}</h1>
              <p className="page-subtitle">{copy.caption}</p>
              <div className="preview-badge"><span className="status-dot" />SYNTHETIC DATA · {token ? `SIGNED IN AS ${accountRole.toUpperCase()}` : "DEMO PREVIEW"}</div>
            </div>
            <div className="welcome-actions">
              <div className="date-pill"><CalendarDays size={13} /> Today <ChevronDown size={12} /></div>
              {canSchedule && <button className="primary-button" onClick={() => { setAppointmentError(""); setAppointmentMessage(""); setShowSchedule(true); }}><CalendarPlus size={14} /> New appointment</button>}
            </div>
          </section>

          {appointmentMessage && <div className="notice" role="status">{appointmentMessage}</div>}
          {appointmentQuery.error && <div className="notice" role="alert">{appointmentQuery.error.message}</div>}

          <section className="metrics-grid" aria-label="Clinic statistics">
            <Metric icon={CalendarDays} label="Appointments today" value="24" trend="+12.5%" note="vs. last Tuesday" />
            <Metric icon={UsersRound} label="Total patients" value="1,284" trend="+8.2%" note="this month" />
            <Metric icon={Clock3} label="Average wait time" value="18 min" trend="-4.3%" note="vs. last week" down />
            <Metric icon={Beaker} label="Pending lab results" value="07" trend="2 urgent" note="need your attention" warning />
          </section>

          <section className="content-grid">
            <div className="primary-column">
              <section className="panel" aria-labelledby="appointments-title">
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title" id="appointments-title">{activeSection === "Patients" ? "Recently active patients" : activeSection === "Lab results" ? "Lab queue" : "Today’s appointments"}</h2>
                    <div className="panel-caption">{appointmentQuery.data ? "Live data from the authenticated API" : "Your schedule is looking good — you’re all caught up."}</div>
                  </div>
                  <button className="view-all" onClick={() => setActiveSection("Appointments")}>View schedule <ArrowRight size={12} /></button>
                </div>
                <div className="tabs" role="tablist" aria-label="Appointment list">
                  {["Today", "Upcoming", "Completed"].map((item) => (
                    <button className={`tab ${tab === item ? "selected" : ""}`} key={item} onClick={() => setTab(item)} role="tab" aria-selected={tab === item}>{item}</button>
                  ))}
                </div>
                <div className="table-scroll">
                  <table className="appointment-table">
                    <thead><tr><th>Time</th><th>Patient</th><th>Visit type</th><th>Provider</th><th>Status</th></tr></thead>
                    <tbody>
                      {visibleAppointments.length ? visibleAppointments.map((item, index) => (
                        <tr key={item.id}>
                          <td className="time-cell">{item.time}</td>
                          <td>
                            <div className="patient-cell"><div className={`avatar ${item.color}`}>{item.initials}</div><div>{item.name}<div className="patient-meta">{item.detail}</div></div></div>
                          </td>
                          <td>{item.kind}</td>
                          <td>{item.provider ?? (index === 0 ? "Dr. Maya Patel" : index % 2 ? "Dr. James Wilson" : "Dr. Maya Patel")}</td>
                          <td><Status status={item.status} /></td>
                        </tr>
                      )) : <tr><td colSpan={5} className="empty-state">No appointments match your search.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="table-footer">
                  <span>Showing {visibleAppointments.length} of 12 appointments</span>
                  <div className="pager"><button aria-label="Previous page"><ChevronLeft size={13} /></button><button aria-label="Next page"><ChevronRight size={13} /></button></div>
                </div>
              </section>

              {!token && <section className="panel" aria-labelledby="activity-title">
                <div className="panel-header">
                  <div><h2 className="panel-title" id="activity-title">Recent activity</h2><div className="panel-caption">Updates from your care team</div></div>
                  <button className="view-all" onClick={() => setActiveSection("Audit log")}>Activity log <ArrowRight size={12} /></button>
                </div>
                <div className="activity-list">
                  {activities.map(({ icon: Icon, action, detail, time }) => (
                    <div className="activity-item" key={action}>
                      <div className="activity-icon"><Icon size={13} /></div>
                      <div className="activity-copy"><strong>{action}</strong><br />{detail}</div>
                      <div className="activity-time">{time}</div>
                    </div>
                  ))}
                </div>
              </section>}
            </div>

            {!token ? <div className="secondary-column">
              <section className="panel" aria-labelledby="utilization-title">
                <div className="panel-header">
                  <div><h2 className="panel-title" id="utilization-title">Clinic utilization</h2><div className="panel-caption">Appointment capacity this week</div></div>
                  <button className="icon-button" aria-label="Utilization options"><MoreHorizontal size={16} /></button>
                </div>
                <div className="utilization-body">
                  <div className="utilization-heading"><span className="utilization-value">78%</span><span className="utilization-change"><ArrowUpRight size={11} /> 6.4%</span></div>
                  <div className="utilization-note">compared to previous week</div>
                  <div className="chart" role="img" aria-label="Weekly clinic capacity chart">
                    {barData.map(([first, second], index) => <div className="chart-day" key={index}><div className="chart-bar" style={{ height: `${first}%` }} /><div className="chart-bar alt" style={{ height: `${second}%` }} /></div>)}
                  </div>
                  <div className="chart-labels"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
                  <div className="legend"><span className="legend-item"><i className="legend-dot" />Available</span><span className="legend-item"><i className="legend-dot alt" />Booked</span></div>
                </div>
              </section>

              <section className="panel" aria-labelledby="labs-title">
                <div className="panel-header">
                  <div><h2 className="panel-title" id="labs-title">Laboratory</h2><div className="panel-caption">A quick look at today’s lab activity</div></div>
                  <button className="view-all" onClick={() => setActiveSection("Lab results")}>All tests <ArrowRight size={12} /></button>
                </div>
                <div className="lab-list">
                  <Lab name="Complete blood count" description="SYN-0004 · 10:24 AM" state="In progress" />
                  <Lab name="Lipid panel" description="SYN-0002 · 10:08 AM" state="Ready" ready />
                  <Lab name="Metabolic panel" description="SYN-0008 · 09:52 AM" state="In progress" />
                </div>
              </section>

              <section className="panel" aria-labelledby="departments-title">
                <div className="panel-header">
                  <div><h2 className="panel-title" id="departments-title">Department overview</h2><div className="panel-caption">Appointments by department</div></div>
                  <button className="view-all" onClick={() => setActiveSection("Care team")}>Details <ArrowRight size={12} /></button>
                </div>
                <div className="department-grid">
                  <Department name="Cardiology" count="08 visits" percent={76} />
                  <Department name="Neurology" count="06 visits" percent={61} />
                  <Department name="Pediatrics" count="05 visits" percent={52} />
                  <Department name="Orthopedics" count="05 visits" percent={48} />
                </div>
              </section>
            </div> : (
              <div className="secondary-column">
                <section className="panel">
                  <div className="panel-header"><div><h2 className="panel-title">{accountRole === "patient" ? "Your care workspace" : "Connected workspace"}</h2><div className="panel-caption">Data shown here is scoped by your authenticated role</div></div><ShieldCheck size={16} color="#16877e" /></div>
                  <div className="utilization-body">
                    <div className="utilization-note">{accountRole === "patient" ? "Your appointments and records are restricted to your own patient identity." : `Your active API session has the ${accountRole.replaceAll("_", " ")} role.`}</div>
                    <div className="synthetic-note"><ShieldCheck size={14} /><span>Every record request is authorized by the API. The role preview does not grant access to data.</span></div>
                  </div>
                </section>
              </div>
            )}
          </section>

          <div className="synthetic-note"><AlertCircle size={14} /><span><strong>Demo workspace:</strong> all patient names, records, activity, and metrics shown in preview are synthetic. Sensitive records are shown only through authenticated API permissions; preview labels do not grant access.</span></div>
          <div style={{ marginTop: 11, color: "#98a4ae", fontSize: 9, textAlign: "right" }}>
            API {healthQuery.isSuccess ? <span style={{ color: "#16877e" }}>● Connected</span> : <span style={{ color: "#c27b4f" }}>● {healthQuery.isLoading ? "Checking" : "Offline"}</span>} · Platform status
          </div>
        </div>
      </main>

      {showConnect && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowConnect(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="connect-title">
            <div className="modal-header"><div><h2 className="modal-title" id="connect-title">Connect to MediCore API</h2><p className="modal-copy">Sign in with a synthetic demo account. Tokens stay in memory and are cleared when you sign out or refresh.</p></div><button className="close-button" aria-label="Close dialog" onClick={() => setShowConnect(false)}><X size={15} /></button></div>
            <form onSubmit={connectAccount}>
              <label className="form-field">Demo account email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
              <label className="form-field">Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
              <div className="panel-caption">Local seed credentials are documented in api/README.md. Never use these accounts in production.</div>
              {authError && <p className="form-error" role="alert">{authError}</p>}
              <div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setShowConnect(false)}>Cancel</button><button type="submit" className="primary-button" disabled={authLoading}>{authLoading ? "Connecting…" : "Sign in securely"}</button></div>
            </form>
          </section>
        </div>
      )}

      {showSchedule && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSchedule(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="schedule-title">
            <div className="modal-header"><div><h2 className="modal-title" id="schedule-title">Schedule an appointment</h2><p className="modal-copy">Booking is validated and persisted by the API. Provider conflicts are rejected transactionally.</p></div><button className="close-button" aria-label="Close dialog" onClick={() => setShowSchedule(false)}><X size={15} /></button></div>
            {!token ? (
              <div>
                <p className="modal-copy">Connect an authenticated API account before scheduling a real appointment.</p>
                <div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setShowSchedule(false)}>Close</button><button type="button" className="primary-button" onClick={() => { setShowSchedule(false); setShowConnect(true); }}>Connect API</button></div>
              </div>
            ) : <form onSubmit={scheduleAppointment}>
              <label className="form-field">Patient
                <select name="patientId" required defaultValue="">
                  <option value="" disabled>{patientOptions.isLoading ? "Loading authorized patients…" : "Select patient"}</option>
                  {patientOptions.data?.map((patient) => <option value={patient.id} key={patient.id}>{patient.first_name} {patient.last_name} · {patient.medical_record_number}</option>)}
                </select>
              </label>
              <label className="form-field">Department
                <select name="departmentId" required value={scheduleDepartment} onChange={(event) => setScheduleDepartment(event.target.value)}>
                  <option value="" disabled>Select department</option>
                  {departmentOptions.data?.map((department) => <option value={department.id} key={department.id}>{department.name}</option>)}
                </select>
              </label>
              <label className="form-field">Provider
                <select name="providerId" required defaultValue="">
                  <option value="" disabled>{staffOptions.isLoading ? "Loading providers…" : "Select provider"}</option>
                  {staffOptions.data?.filter((staff) => staff.role === "doctor" && staff.departmentId === scheduleDepartment).map((provider) => <option value={provider.id} key={provider.id}>Dr. {provider.first_name} {provider.last_name}</option>)}
                </select>
              </label>
              <label className="form-field">Start time<input name="startsAt" type="datetime-local" required /></label>
              <label className="form-field">Visit reason<input name="reason" placeholder="e.g. Routine follow-up" minLength={3} maxLength={160} required /></label>
              {appointmentError && <p className="form-error" role="alert">{appointmentError}</p>}
              <div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setShowSchedule(false)}>Cancel</button><button type="submit" className="primary-button">Create appointment</button></div>
            </form>}
          </section>
        </div>
      )}
    </div>
  );
}

function Metric({ icon: Icon, label, value, trend, note, down = false, warning = false }: {
  icon: typeof CalendarDays; label: string; value: string; trend: string; note: string; down?: boolean; warning?: boolean;
}) {
  return (
    <article className="metric-card">
      <div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={15} /></span></div>
      <div className="metric-value">{value}</div>
      <div className="metric-bottom">{warning ? <span className="metric-trend orange">{trend}</span> : <span className={`metric-trend ${down ? "" : ""}`}>{down ? <ArrowDownRight size={11} /> : <ArrowUpRight size={11} />}{trend}</span>}<span>{note}</span></div>
    </article>
  );
}

function Status({ status }: { status: Appointment["status"] }) {
  const className = status === "Confirmed" ? "confirmed" : status === "Checked in" ? "checked-in" : status === "Completed" ? "completed" : "";
  return <span className={`status-pill ${className}`}><span className="status-dot" style={{ width: 5, height: 5 }} />{status}</span>;
}

function Lab({ name, description, state, ready = false }: { name: string; description: string; state: string; ready?: boolean }) {
  return <div className="lab-row"><div className="lab-symbol"><ClipboardList size={13} /></div><div className="lab-info"><div className="lab-name">{name}</div><div className="lab-description">{description}</div></div><span className={`lab-state ${ready ? "ready" : ""}`}>{state}</span></div>;
}

function Department({ name, count, percent }: { name: string; count: string; percent: number }) {
  return <div className="department-card"><div className="department-number">{count.slice(0, 2)}</div><div className="department-name">{name} · {count}</div><div className="department-bar"><span style={{ width: `${percent}%` }} /></div></div>;
}

async function getApiData<T>(url: string, accessToken: string): Promise<T> {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, credentials: "include" });
  const body = await response.json();
  if (!response.ok) throw new Error(body?.error?.message ?? "The API request failed.");
  return body.data as T;
}
