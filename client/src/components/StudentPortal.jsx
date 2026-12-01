import { useEffect, useState } from "react";
import { apiRequest } from "../api";

export default function StudentPortal({
  profile,
  penalties,
  settings,
  refreshTick,
  onRefresh,
  notify,
}) {
  const [trips, setTrips] = useState([]);
  const [bookings, setBookings] = useState([]);

  useEffect(() => {
    async function loadStudentData() {
      try {
        const [tripsRes, bookingsRes] = await Promise.all([
          apiRequest("/api/trips"),
          apiRequest("/api/bookings/my"),
        ]);
        setTrips(tripsRes.trips);
        setBookings(bookingsRes.bookings);
      } catch (err) {
        notify(err.message, "error");
      }
    }
    loadStudentData();
  }, [refreshTick, notify]);

  const restricted =
    Boolean(profile.is_restricted) ||
    Number(profile.trust_score) < Number(settings.min_trust_threshold);

  const handleBook = async (tripId) => {
    try {
      const res = await apiRequest("/api/bookings/book", {
        method: "POST",
        body: { trip_id: tripId },
      });
      notify(res.message, "success");
      onRefresh();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleCancel = async (bookingId, inLateWindow) => {
    const msg = inLateWindow
      ? "You are inside the late-cancellation window. Cancel this seat anyway?"
      : "Cancel this booking? Any waitlisted rider will automatically take the seat.";
    if (!window.confirm(msg)) return;

    try {
      const res = await apiRequest("/api/bookings/cancel", {
        method: "POST",
        body: { booking_id: bookingId },
      });
      notify(res.message, "success");
      onRefresh();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  return (
    <>
      {restricted && (
        <div className="alert alert-warning">
          <strong>Booking Restricted (FR-G7-05):</strong> Your trust score (
          {profile.trust_score}) fell below the required threshold (
          {settings.min_trust_threshold}). New bookings are paused until{" "}
          <strong>{profile.cooldown_until || "score restoration"}</strong>.
        </div>
      )}

      {/* Upcoming Trips */}
      <section className="card">
        <h2>Scheduled Bus Trips</h2>
        <table>
          <thead>
            <tr>
              <th>Route</th>
              <th>Departure</th>
              <th>Cancel Cutoff</th>
              <th>Available Seats</th>
              <th>Waitlist</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {trips.length === 0 ? (
              <tr>
                <td colSpan="6" className="muted">
                  No trips scheduled.
                </td>
              </tr>
            ) : (
              trips.map((t) => (
                <tr key={t.id}>
                  <td>
                    <strong>{t.route_name}</strong>
                  </td>
                  <td>{t.departure_time}</td>
                  <td>{t.cancel_deadline}</td>
                  <td>
                    <strong>{t.available_seats}</strong> / {t.capacity}
                  </td>
                  <td>{t.waitlist_count} waiting</td>
                  <td>
                    {!t.is_bookable ? (
                      <span className="muted">
                        {t.status === "CANCELLED"
                          ? "Trip Cancelled"
                          : "Departed"}
                      </span>
                    ) : t.my_booking ? (
                      <span className={`badge badge-${t.my_booking.status}`}>
                        Active: {t.my_booking.status}
                      </span>
                    ) : restricted ? (
                      <button className="btn-sm" disabled>
                        Restricted
                      </button>
                    ) : t.available_seats > 0 ? (
                      <button
                        className="btn-sm"
                        onClick={() => handleBook(t.id)}
                      >
                        Book Seat
                      </button>
                    ) : (
                      <button
                        className="btn-sm btn-warning"
                        onClick={() => handleBook(t.id)}
                      >
                        Join Waitlist
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {/* My Bookings */}
      <section className="card">
        <h2>My Seat Bookings</h2>
        <table>
          <thead>
            <tr>
              <th>Route</th>
              <th>Departure</th>
              <th>Status</th>
              <th>Cutoff Deadline</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {bookings.length === 0 ? (
              <tr>
                <td colSpan="5" className="muted">
                  You have no bookings yet.
                </td>
              </tr>
            ) : (
              bookings.map((b) => (
                <tr key={b.id}>
                  <td>{b.route_name}</td>
                  <td>{b.departure_time}</td>
                  <td>
                    <span className={`badge badge-${b.status}`}>
                      {b.status === "WAITLISTED"
                        ? `WAITLISTED (#${b.waitlist_pos})`
                        : b.status}
                    </span>
                  </td>
                  <td>{b.cancel_deadline}</td>
                  <td>
                    {b.can_cancel ? (
                      <button
                        className="btn-sm btn-danger"
                        onClick={() => handleCancel(b.id, b.in_late_window)}
                      >
                        Cancel Booking
                        {b.in_late_window ? " (Late Cancel Window)" : ""}
                      </button>
                    ) : b.status === "CONFIRMED" ? (
                      <span className="muted">Cutoff passed</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {/* Trust Score & Penalty History (FR-G7-07) */}
      <section className="card">
        <h2>Trust Score & Recent Penalty History (FR-G7-07)</h2>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Reason</th>
              <th>Points Deducted</th>
              <th>Status</th>
              <th>Admin Reversal Note</th>
            </tr>
          </thead>
          <tbody>
            {penalties.length === 0 ? (
              <tr>
                <td colSpan="5" className="muted">
                  No penalties recorded on your profile.
                </td>
              </tr>
            ) : (
              penalties.map((p) => (
                <tr key={p.id}>
                  <td>{p.created_at}</td>
                  <td>{p.reason}</td>
                  <td>
                    <strong>-{p.points_deducted} pts</strong>
                  </td>
                  <td>
                    <span className={`badge badge-${p.status}`}>
                      {p.status}
                    </span>
                  </td>
                  <td>{p.reversal_note || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </>
  );
}
