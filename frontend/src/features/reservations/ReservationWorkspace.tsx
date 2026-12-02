import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import "./workspace.css";

const sessionKey = "orangersvp.session";
const sessionSchema = z.object({
  user: z.object({
    id: z.number(),
    name: z.string(),
    platformRole: z.string(),
  }),
  tokenPair: z.object({ accessToken: z.string(), refreshToken: z.string() }),
});
type Session = z.infer<typeof sessionSchema>;

function readSession(): Session | null {
  try {
    const saved = localStorage.getItem(sessionKey);
    return saved
      ? (sessionSchema.safeParse(JSON.parse(saved)).data ?? null)
      : null;
  } catch {
    return null;
  }
}

// Refresh tokens are single-use. Coordinate rotation across tabs.
function withSessionLock<T>(task: () => Promise<T>): Promise<T> {
  return navigator.locks.request(sessionKey, task);
}

type Restaurant = {
  id: number;
  name: string;
  timezone: string;
  maxPartySize: number;
  isActive: boolean;
};
type Table = {
  id: number;
  name: string;
  maxCapacity: number;
  minCapacity: number;
  isActive: boolean;
};
type Booking = {
  id: number;
  restaurantId: number;
  tableId: number;
  guestName: string;
  partySize: number;
  startsAt: string;
  endsAt: string;
  status: string;
  source: string;
};
class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
async function api<T>(
  path: string,
  token?: string,
  method = "GET",
  body?: object,
): Promise<T> {
  const response = await fetch(
    (import.meta.env.VITE_API_URL ?? "/api") + path,
    {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  if (response.status === 204) return undefined as T;
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(
      typeof data.error === "string"
        ? data.error
        : "Check the submitted fields.",
      response.status,
    );
  return data as T;
}
function BookingTimePicker({
  restaurant,
  initialStartsAt,
  useSavedBooking,
}: {
  restaurant: Restaurant;
  initialStartsAt?: string;
  useSavedBooking: boolean;
}) {
  const formatDay = new Intl.DateTimeFormat("sv-SE", {
    timeZone: restaurant.timezone,
  });
  const today = formatDay.format(new Date());
  const savedDay = initialStartsAt
    ? formatDay.format(new Date(initialStartsAt))
    : "";
  const [day, setDay] = useState(
    useSavedBooking ? (savedDay >= today ? savedDay : "") : today,
  );
  const [result, setResult] = useState<{
    day: string;
    slots: { startsAt: string }[];
    error?: string;
  }>();
  const [chosenIndex, setIndex] = useState<number>();
  const slots = result?.day === day ? result.slots : [];
  const index =
    chosenIndex ??
    (useSavedBooking
      ? slots.findIndex(
          (slot) =>
            Date.parse(slot.startsAt) === Date.parse(initialStartsAt ?? ""),
        )
      : 0);
  const selectedSlot = slots[index];
  const formatTime = new Intl.DateTimeFormat("en", {
    timeZone: restaurant.timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  const label = (slot: { startsAt: string }) =>
    formatTime.format(new Date(slot.startsAt));

  useEffect(() => {
    let current = true;
    if (!day) return;
    const params = new URLSearchParams({
      restaurantId: String(restaurant.id),
      date: day,
    });
    api<{ startsAt: string }[]>(`/reservations/slots?${params}`)
      .then((slots) => {
        if (current) setResult({ day, slots });
      })
      .catch(() => {
        if (current)
          setResult({
            day,
            slots: [],
            error: "Could not load times. Select a date again.",
          });
      });
    return () => {
      current = false;
    };
  }, [day, restaurant.id]);

  const changeDay = (nextDay: string) => {
    if (nextDay === day) return;
    setDay(nextDay);
    setIndex(useSavedBooking ? -1 : 0);
    setResult(undefined);
  };
  const moveDay = (offset: number) => {
    const next = new Date((day || today) + "T00:00:00Z");
    next.setUTCDate(next.getUTCDate() + offset);
    changeDay(next.toISOString().slice(0, 10));
  };

  return (
    <fieldset className="booking-time">
      <legend>Date and time</legend>
      <label htmlFor="booking-date">Date</label>
      <div className="slot-controls">
        <button
          type="button"
          aria-label="Previous day"
          disabled={!day || day <= today}
          onClick={() => moveDay(-1)}
        >
          ‹
        </button>
        <input
          id="booking-date"
          type="date"
          min={today}
          value={day}
          required
          onChange={(event) => changeDay(event.target.value)}
        />
        <button
          type="button"
          aria-label="Next day"
          onClick={() => moveDay(1)}
        >
          ›
        </button>
      </div>
      {slots.length > 0 ? (
        <>
          <label htmlFor="booking-time" className="slot-heading">
            Reservation time
          </label>
          <div className="slot-controls">
            <button
              type="button"
              aria-label="Earlier time"
              disabled={index <= 0}
              onClick={() => setIndex(index - 1)}
            >
              −
            </button>
            <select
              id="booking-time"
              name="startsAt"
              value={selectedSlot?.startsAt ?? ""}
              required
              onChange={(event) =>
                setIndex(
                  slots.findIndex(
                    (slot) => slot.startsAt === event.target.value,
                  ),
                )
              }
            >
              <option value="" disabled>
                Choose a time
              </option>
              {slots.map((slot) => (
                <option key={slot.startsAt} value={slot.startsAt}>
                  {label(slot)}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="Later time"
              disabled={index === slots.length - 1}
              onClick={() => setIndex(index + 1)}
            >
              +
            </button>
          </div>
        </>
      ) : (
        <p
          role="status"
          className={
            day && result?.day === day ? "booking-time-unavailable" : undefined
          }
        >
          {!day
            ? "Choose a date."
            : result?.day !== day
              ? "Loading times…"
              : (result.error ?? "No bookable times for this date.")}
        </p>
      )}
    </fieldset>
  );
}

type Notice = {
  id: number;
  message: string;
  tone: "success" | "cancelled" | "error";
};

function Notification({
  notice,
  dismiss,
}: {
  notice: Notice;
  dismiss: (id: number) => void;
}) {
  useEffect(() => {
    const timeout = window.setTimeout(() => dismiss(notice.id), 5000);
    return () => window.clearTimeout(timeout);
  }, [dismiss, notice.id]);

  const icons = {
    success: "m8 12 2.5 2.5L16 9",
    cancelled: "m9 9 6 6m0-6-6 6",
    error: "M12 7.5v5m0 3.5h.01",
  };
  return (
    <div className="notification" data-tone={notice.tone}>
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <path d={icons[notice.tone]} />
      </svg>
      <p role={notice.tone === "error" ? "alert" : "status"} title={notice.message}>
        {notice.message}
      </p>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => dismiss(notice.id)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}

export default function ReservationWorkspace() {
  const [session, setSession] = useState(readSession);
  const [signup, setSignup] = useState(false);
  const authEmailRef = useRef<HTMLInputElement>(null);
  const authPasswordRef = useRef<HTMLInputElement>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selected, setSelected] = useState(0);
  const [tables, setTables] = useState<Table[] | null>(null);
  const [board, setBoard] = useState<Booking[]>([]);
  const [myBookings, setMyBookings] = useState<{
    userId: number;
    rows: Booking[] | null;
  }>();
  const [date, setDate] = useState("");
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextNoticeId = useRef(0);
  const notify = useCallback(
    (message: string, tone: Notice["tone"] = "error") => {
      const notice = { id: ++nextNoticeId.current, message, tone };
      setNotices((current) =>
        [
          ...current.filter(
            (item) => item.message !== message || item.tone !== tone,
          ),
          notice,
        ].slice(-2),
      );
    },
    [],
  );
  const dismissNotice = useCallback((id: number) => {
    setNotices((current) => current.filter((notice) => notice.id !== id));
  }, []);
  const [busy, setBusy] = useState(false);
  const cancelDialogRef = useRef<HTMLDialogElement>(null);
  const pendingCancellation = useRef<(() => void) | null>(null);
  const [revision, setRevision] = useState(0);
  const updateSession = useCallback((next: Session | null, persist = true) => {
    if (persist) {
      if (next) localStorage.setItem(sessionKey, JSON.stringify(next));
      else localStorage.removeItem(sessionKey);
    }
    setSession(next);
    if (!next) {
      setTables(null);
      setMyBookings(undefined);
      setBoard([]);
    }
  }, []);

  useEffect(() => {
    const syncSession = (event: StorageEvent) => {
      if (
        event.storageArea === localStorage &&
        (event.key === sessionKey || event.key === null)
      )
        updateSession(readSession(), false);
    };
    window.addEventListener("storage", syncSession);
    return () => window.removeEventListener("storage", syncSession);
  }, [updateSession]);

  const userId = session?.user.id;
  const authenticatedApi = useCallback(
    async <T,>(
      path: string,
      accessToken?: string,
      method = "GET",
      body?: object,
    ): Promise<T> => {
      const initial = readSession();
      try {
        return await api<T>(path, accessToken, method, body);
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          error.status !== 401 ||
          !initial ||
          initial.user.id !== userId
        )
          throw error;

        const renewed = await withSessionLock(async () => {
          const latest = readSession();
          if (!latest || latest.user.id !== initial.user.id) throw error;
          if (latest.tokenPair.accessToken !== accessToken) return latest;

          try {
            const next = await api<Session>(
              "/auth/refresh",
              undefined,
              "POST",
              {
                refreshToken: latest.tokenPair.refreshToken,
              },
            );
            updateSession(next);
            return next;
          } catch (refreshError) {
            if (
              refreshError instanceof ApiError &&
              refreshError.status === 401
            ) {
              updateSession(null);
              throw new ApiError("Your session expired. Sign in again.", 401);
            }
            throw refreshError;
          }
        });
        return api<T>(path, renewed.tokenPair.accessToken, method, body);
      }
    },
    [updateSession, userId],
  );

  const restaurant = restaurants.find((item) => item.id === selected);
  const token = session?.tokenPair.accessToken;
  const staff = tables !== null;
  const { pathname, search, key: locationKey } = useLocation();
  const navigate = useNavigate();
  const showReservations = pathname === "/reservations";
  const showTables = pathname === "/tables";
  const showBooking = !showReservations && !showTables;
  const params = new URLSearchParams(search);
  const editId = showBooking ? params.get("edit") : null;
  const bookingHistory =
    myBookings && myBookings.userId === userId ? myBookings : undefined;
  const mine = bookingHistory?.rows ?? [];
  const [editResult, setEditResult] = useState<{
    id: string;
    userId: number;
    locationKey: string;
    booking: Booking | null;
  }>();
  const currentEdit = editResult?.id === editId &&
    editResult.userId === userId && editResult.locationKey === locationKey
    ? editResult
    : undefined;
  const draft = currentEdit?.booking;
  const bookingStaff = staff && editId === null;
  const bookingRestaurant =
    editId === null
      ? restaurant
      : draft &&
        restaurants.find((row) => row.id === draft.restaurantId);
  useEffect(() => {
    if (!token || userId === undefined || editId === null) return;
    let current = true;
    authenticatedApi<Booking>(`/reservations/${encodeURIComponent(editId)}`, token)
      .then((booking) => {
        if (current) setEditResult({ id: editId, userId, locationKey, booking });
      })
      .catch(() => {
        if (current) setEditResult({ id: editId, userId, locationKey, booking: null });
      });
    return () => { current = false; };
  }, [authenticatedApi, editId, locationKey, token, userId]);
  useEffect(() => {
    let current = true;
    api<Restaurant[]>("/restaurants")
      .then((rows) => {
        if (current) {
          setRestaurants(rows.filter((row) => row.isActive));
          setSelected(rows.find((row) => row.isActive)?.id ?? 0);
        }
      })
      .catch((error) => {
        if (current) notify(error.message);
      });
    return () => {
      current = false;
    };
  }, [notify]);
  useEffect(() => {
    if (!restaurant) return;
    setDate(
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: restaurant.timezone,
      }).format(new Date()),
    );
  }, [restaurant]);
  useEffect(() => {
    if (!token || !selected) return;
    let current = true;
    authenticatedApi<Table[]>(`/restaurants/${selected}/tables`, token)
      .then((rows) => {
        if (current) setTables(rows);
      })
      .catch((error) => {
        if (current) {
          setTables(null);
          if (error.status !== 403) notify(error.message);
        }
      });
    return () => {
      current = false;
    };
  }, [authenticatedApi, notify, token, selected, revision]);
  useEffect(() => {
    if (!token || userId === undefined) return;
    let current = true;
    authenticatedApi<Booking[]>("/reservations/mine", token)
      .then((rows) => {
        if (current) setMyBookings({ userId, rows });
      })
      .catch((error) => {
        if (current) {
          setMyBookings({ userId, rows: null });
          notify(error.message);
        }
      });
    return () => {
      current = false;
    };
  }, [authenticatedApi, notify, token, userId, revision]);
  useEffect(() => {
    if (!token || !selected || !staff || !date) return;
    let current = true;
    let refreshTimer: number | undefined;
    const loadBoard = async (initial = false) => {
      try {
        if (initial || !document.hidden) {
          const rows = await authenticatedApi<Booking[]>(
            `/reservations?restaurantId=${selected}&date=${date}`,
            token,
          );
          if (current) setBoard(rows);
        }
      } catch (error) {
        if (!current) return;
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 403)
        ) {
          setBoard([]);
          notify(error.message);
          return;
        }
        if (initial)
          notify(
            error instanceof Error
              ? error.message
              : "Could not load reservations.",
          );
      }
      if (current)
        refreshTimer = window.setTimeout(() => void loadBoard(), 5000);
    };
    void loadBoard(true);
    return () => {
      current = false;
      window.clearTimeout(refreshTimer);
    };
  }, [authenticatedApi, notify, token, selected, staff, date, revision]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  };
  const auth = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      const credentials = {
        email: String(fields.get("email")),
        password: String(fields.get("password")),
      };
      if (signup)
        await api("/users", undefined, "POST", {
          ...credentials,
          name: String(fields.get("name")),
        });
      await withSessionLock(async () => {
        updateSession(
          await api<Session>("/auth/login", undefined, "POST", credentials),
        );
      });
    });
  };
  const book = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!bookingRestaurant || (editId !== null && !draft)) return;
    const fields = new FormData(event.currentTarget);
    const form = event.currentTarget;
    const source = String(fields.get("source") ?? "online");
    const startsAt =
      source === "walk_in"
        ? new Date().toISOString()
        : String(fields.get("startsAt") ?? "");
    if (!startsAt) {
      notify("Choose a reservation time first.");
      return;
    }
    const details = {
      startsAt,
      partySize: Number(fields.get("partySize")),
      guestName: String(fields.get("guestName")),
    };
    void run(async () => {
      try {
        if (editId) {
          await authenticatedApi(
            `/reservations/${editId}`,
            token,
            "PATCH",
            details,
          );
        } else {
          await authenticatedApi("/reservations", token, "POST", {
            ...details,
            restaurantId: bookingRestaurant.id,
            source,
            ...(source === "online"
              ? {}
              : { tableId: Number(fields.get("tableId")) }),
          });
        }
        notify(editId ? "Reservation updated" : "Reservation made", "success");
        if (draft) navigate("/reservations");
        else form.reset();
      } finally {
        setRevision((value) => value + 1);
      }
    });
  };
  const format = (instant: string, timezone?: string) =>
    new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(instant));
  const [source, setSource] = useState("phone");
  const partySizeInput = useRef<HTMLInputElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(
    () => window.matchMedia("(min-width: 48rem)").matches,
  );
  const closeSidebar = () => setSidebarOpen(false);
  const pageTitle = !session
    ? "Reservations"
    : showReservations
      ? staff
        ? "Service day board"
        : "My reservations"
      : showTables
        ? "Dining tables"
        : editId
          ? "Edit reservation"
          : "Book a table";

  return (
    <div
      className="rsvp"
      data-auth-page={!session}
      data-sidebar-open={Boolean(session && sidebarOpen)}
      data-booking-page={Boolean(session && showBooking)}
    >
      {session && (
        <dialog
          className="reservation-cancel-dialog"
          ref={cancelDialogRef}
          aria-labelledby="reservation-cancel-title"
          onClose={() => { pendingCancellation.current = null; }}
        >
          <h2 id="reservation-cancel-title">Cancel this reservation?</h2>
          <div className="rsvp-actions">
            <button type="button" autoFocus onClick={() => cancelDialogRef.current?.close()}>
              Keep
            </button>
            <button type="button" className="reservation-cancel" onClick={() => {
              const cancel = pendingCancellation.current;
              pendingCancellation.current = null;
              cancelDialogRef.current?.close();
              cancel?.();
            }}>
              Cancel
            </button>
          </div>
        </dialog>
      )}
      <header>
        <div className="rsvp-brand">
          {session && (
            <button
              type="button"
              className="rsvp-menu-toggle"
              aria-label={sidebarOpen ? "Close menu" : "Open menu"}
              aria-expanded={sidebarOpen}
              aria-controls="rsvp-sidebar"
              onClick={() => setSidebarOpen((open) => !open)}
            >
              <svg
                width={sidebarOpen ? 24 : 30}
                height={sidebarOpen ? 24 : 30}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                {sidebarOpen ? (
                  <path d="M6 5v14m11-12-5 5 5 5" strokeLinejoin="round" />
                ) : (
                  <path d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          )}
          <Link to="/">
            Orange<span>RSVP</span>
          </Link>
        </div>
        {session && (
          <div className="rsvp-account">
            <span className="rsvp-account-name">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="8" r="3.5" />
                <path d="M5 20v-1a7 7 0 0 1 14 0v1" />
              </svg>
              {session.user.name}
            </span>
            <button
              className="rsvp-sign-out"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await withSessionLock(async () => {
                    const latest = readSession();
                    if (latest?.user.id !== session.user.id) return;
                    try {
                      await api(
                        "/auth/logout",
                        latest.tokenPair.accessToken,
                        "POST",
                        {
                          refreshToken: latest.tokenPair.refreshToken,
                        },
                      );
                    } finally {
                      updateSession(null);
                    }
                  });
                })
              }
            >
              Sign out
            </button>
          </div>
        )}
      </header>
      <div className="rsvp-layout">
        {session && (
          <aside id="rsvp-sidebar" hidden={!sidebarOpen}>
            <Link
              className="rsvp-home"
              to="/"
              aria-label="Home"
              onClick={closeSidebar}
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
                <path d="M9 21v-7h6v7" />
              </svg>
            </Link>
            <nav aria-label="Reservations">
              <NavLink
                to="/book"
                end
                onClick={closeSidebar}
                className={showBooking ? "current-page" : undefined}
              >
                Book a table
              </NavLink>
              <NavLink to="/reservations" onClick={closeSidebar}>
                {staff ? "Day board" : "My reservations"}
              </NavLink>
              {(staff || showTables) && (
                <NavLink to="/tables" onClick={closeSidebar}>
                  Dining tables
                </NavLink>
              )}
            </nav>
          </aside>
        )}
        <main className="rsvp-content">
          <h1>{pageTitle}</h1>
          <div
            className="notification-stack"
            role="region"
            aria-label="Notifications"
          >
            {notices.map((notice) => (
              <Notification
                key={notice.id}
                notice={notice}
                dismiss={dismissNotice}
              />
            ))}
          </div>
          {!session ? (
            <section className="rsvp-auth">
              <h2>{signup ? "Create an account" : "Sign in"}</h2>
              <form onSubmit={auth}>
                {signup && (
                  <label>
                    Name
                    <input name="name" required />
                  </label>
                )}
                <div className="demo-account-picker">
                  <label>
                    Email
                    <input
                      ref={authEmailRef}
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                    />
                  </label>
                  {!signup && !busy && (
                    <div
                      className="demo-account-options"
                      role="group"
                      aria-label="Autofill a demo account"
                    >
                      {[
                        { label: "Demo Customer", username: "demoCustomer1" },
                        { label: "Demo Manager", username: "demoManager1" },
                      ].map(({ label, username }) => (
                        <button
                          key={username}
                          type="button"
                          onClick={() => {
                            if (
                              authEmailRef.current &&
                              authPasswordRef.current
                            ) {
                              authEmailRef.current.value = `${username}@gmail.com`;
                              authPasswordRef.current.value = username;
                              authPasswordRef.current.focus();
                            }
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <label>
                  Password
                  <input
                    ref={authPasswordRef}
                    name="password"
                    type="password"
                    required
                    autoComplete={signup ? "new-password" : "current-password"}
                  />
                </label>
                <button className="rsvp-primary" disabled={busy}>
                  {signup ? "Create account" : "Sign in"}
                </button>
                <button
                  type="button"
                  onClick={() => setSignup((value) => !value)}
                >
                  {signup ? "Use existing account" : "Create customer account"}
                </button>
              </form>
            </section>
          ) : (
            <>
              {(showBooking || showTables || staff) &&
                (editId === null || draft) && (
                  <section className={showBooking ? "booking-card" : undefined}>
                    <label>
                      <span className="restaurant-label">Restaurant</span>
                      <select
                        className="restaurant-select"
                        value={
                          showBooking ? (bookingRestaurant?.id ?? 0) : selected
                        }
                        disabled={Boolean(editId) || busy}
                        onChange={(event) => {
                          const restaurantId = Number(event.target.value);
                          setSelected(restaurantId);
                          setTables(null);
                          setBoard([]);
                        }}
                      >
                        {restaurants.length === 0 && (
                          <option value={0}>No active restaurants</option>
                        )}
                        {restaurants.length > 0 &&
                          showBooking &&
                          !bookingRestaurant && (
                            <option value={0} disabled>
                              Choose a restaurant
                            </option>
                          )}
                        {restaurants.map((row) => (
                          <option value={row.id} key={row.id}>
                            {row.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </section>
                )}
              {showBooking && editId !== null && (
                <>
                  {!draft && (
                    <p>
                      {currentEdit
                        ? "Reservation unavailable."
                        : "Loading reservation…"}
                    </p>
                  )}
                  {draft && editId && !bookingRestaurant && (
                    <p>
                      This restaurant is no longer accepting reservation
                      changes.
                    </p>
                  )}
                </>
              )}
              {bookingRestaurant && showBooking && (
                <section
                  id="booking"
                  className="booking-card"
                  aria-label="Booking details"
                >
                  <form
                    key={
                      draft
                        ? `edit:${draft.id}`
                        : bookingRestaurant.id
                    }
                    onSubmit={book}
                  >
                    {bookingStaff && (
                      <>
                        <label>
                          Add reservation
                          <select
                            name="source"
                            value={source}
                            onChange={(event) => setSource(event.target.value)}
                          >
                            <option value="phone">Phone booking</option>
                            <option value="walk_in">Walk-in now</option>
                          </select>
                        </label>
                        <label>
                          Table
                          <select name="tableId" required>
                            <option value="">Choose a table</option>
                            {tables
                              .filter((row) => row.isActive)
                              .map((row) => (
                                <option key={row.id} value={row.id}>
                                  {row.name} · {row.minCapacity}–
                                  {row.maxCapacity} guests
                                </option>
                              ))}
                          </select>
                        </label>
                      </>
                    )}
                    {(!bookingStaff || source !== "walk_in") && (
                      <BookingTimePicker
                        key={bookingRestaurant.id}
                        restaurant={bookingRestaurant}
                        useSavedBooking={Boolean(draft)}
                        initialStartsAt={
                          draft?.restaurantId === bookingRestaurant.id
                            ? draft?.startsAt
                            : undefined
                        }
                      />
                    )}
                    <label htmlFor="booking-party-size">Party size</label>
                    <div className="slot-controls">
                      <button
                        type="button"
                        aria-label="Fewer guests"
                        onClick={() => partySizeInput.current?.stepDown()}
                      >
                        −
                      </button>
                      <input
                        id="booking-party-size"
                        ref={partySizeInput}
                        name="partySize"
                        type="number"
                        min={1}
                        max={bookingRestaurant.maxPartySize}
                        defaultValue={draft?.partySize ?? 1}
                        required
                      />
                      <button
                        type="button"
                        aria-label="More guests"
                        onClick={() => partySizeInput.current?.stepUp()}
                      >
                        +
                      </button>
                    </div>
                    <label>
                      Guest name
                      <input
                        name="guestName"
                        defaultValue={draft?.guestName}
                        maxLength={100}
                        required
                      />
                    </label>
                    <div className="rsvp-actions">
                      <button
                        className={!editId && !(bookingStaff && source === "walk_in") ? "make-reservation" : undefined}
                        disabled={busy}
                      >
                        {editId
                          ? "Save changes"
                          : bookingStaff && source === "walk_in"
                            ? "Seat walk-in"
                            : "Make Reservation"}
                      </button>
                    </div>
                  </form>
                </section>
              )}
              {showTables &&
                (staff ? (
                  <section id="tables" aria-label="Table management">
                    {tables.map((row) => (
                      <p key={row.id}>
                        {row.name} · {row.minCapacity}–{row.maxCapacity} seats{" "}
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await authenticatedApi(
                                `/tables/${row.id}`,
                                token,
                                "PATCH",
                                {
                                  isActive: !row.isActive,
                                },
                              );
                              setRevision((value) => value + 1);
                            })
                          }
                        >
                          {row.isActive ? "Deactivate" : "Activate"}
                        </button>
                      </p>
                    ))}
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = event.currentTarget;
                        const fields = new FormData(form);
                        void run(async () => {
                          await authenticatedApi(
                            `/restaurants/${selected}/tables`,
                            token,
                            "POST",
                            {
                              name: String(fields.get("name")),
                              maxCapacity: Number(fields.get("capacity")),
                            },
                          );
                          form.reset();
                          setRevision((value) => value + 1);
                        });
                      }}
                    >
                      <label>
                        Table name
                        <input name="name" required />
                      </label>
                      <label>
                        Seats
                        <input
                          name="capacity"
                          type="number"
                          min={1}
                          max={32767}
                          required
                        />
                      </label>
                      <button disabled={busy}>Add table</button>
                    </form>
                  </section>
                ) : (
                  <p>
                    Choose a restaurant where you have staff access to manage
                    tables.
                  </p>
                ))}
              {showReservations && (
                <section id="reservations" aria-label={pageTitle}>
                  {staff && (
                    <label>
                      Service date
                      <input
                        type="date"
                        value={date}
                        onChange={(event) => {
                          setBoard([]);
                          setDate(event.target.value);
                        }}
                      />
                    </label>
                  )}
                  {(staff ? board : mine).length === 0 && (
                    <p>No reservations to show.</p>
                  )}
                  {(staff ? board : mine).map((row) => {
                    const venue = restaurants.find(
                      (item) => item.id === row.restaurantId,
                    );
                    const location = staff
                      ? tables.find((table) => table.id === row.tableId)?.name
                      : venue?.name;
                    const editable =
                      Boolean(venue) &&
                      (row.status === "pending" ||
                        row.status === "confirmed") &&
                      Date.parse(row.startsAt) > Date.now();
                    return (
                      <article key={row.id} className="reservation-row">
                        <div>
                          <strong>{row.guestName}</strong>
                          <p className="reservation-details">
                            <time dateTime={row.startsAt}>
                              {format(row.startsAt, venue?.timezone)}
                            </time>
                            <span className="reservation-party">
                              <svg
                                width="16"
                                height="16"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                role="img"
                                aria-label={
                                  row.partySize === 1 ? "guest" : "guests"
                                }
                              >
                                <circle cx="12" cy="8" r="3.5" />
                                <path d="M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1" />
                              </svg>
                              {row.partySize}
                            </span>
                            {location && <span>{location}</span>}
                            <span
                              className="reservation-status"
                              data-status={row.status}
                            >
                              {staff && row.status === "cancelled" && (
                                <span aria-hidden="true">× </span>
                              )}
                              {row.status === "no_show"
                                ? "No-show"
                                : row.status}
                            </span>
                          </p>
                        </div>
                        <div className="reservation-actions">
                          {editable && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                navigate(
                                  `/book?edit=${row.id}`,
                                )
                              }
                            >
                              Edit
                            </button>
                          )}
                          {(row.status === "pending"
                            ? ["confirm", "cancel"]
                            : row.status === "confirmed"
                              ? staff
                                ? ["seat", "no-show", "cancel"]
                                : [
                                    ...(Date.parse(row.startsAt) > Date.now()
                                      ? ["unconfirm"]
                                      : []),
                                    "cancel",
                                  ]
                              : row.status === "seated" && staff
                                ? ["complete"]
                                : []
                          ).map((action) => (
                            <button
                              key={action}
                              className={
                                action === "cancel"
                                  ? "reservation-cancel"
                                  : undefined
                              }
                              disabled={busy}
                              onClick={() => {
                                const submitAction = () => void run(async () => {
                                  try {
                                    await authenticatedApi(
                                      `/reservations/${row.id}/${action}`,
                                      token,
                                      "POST",
                                    );
                                    const messages: Record<string, string> = {
                                      confirm: "Reservation Confirmed",
                                      unconfirm: "Reservation Unconfirmed",
                                      cancel: "Reservation Cancelled",
                                    };
                                    notify(
                                      messages[action] ??
                                        "Reservation updated.",
                                      action === "cancel"
                                        ? "cancelled"
                                        : "success",
                                    );
                                  } finally {
                                    setRevision((value) => value + 1);
                                  }
                                });
                                if (action === "cancel") {
                                  pendingCancellation.current = submitAction;
                                  cancelDialogRef.current?.showModal();
                                } else {
                                  submitAction();
                                }
                              }}
                            >
                              {action === "no-show"
                                ? "No-show"
                                : action[0].toUpperCase() + action.slice(1)}
                            </button>
                          ))}
                        </div>
                      </article>
                    );
                  })}
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
