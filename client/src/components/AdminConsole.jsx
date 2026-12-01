import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../api";

export default function AdminConsole({ refreshTick, onRefresh, notify }) {
  const [settings, setSettings] = useState({
    cancel_cutoff_mins: 30,
    late_cancel_window_mins: 60,
    checkin_grace_mins: 15,
    noshow_penalty_pts: 25,
    min_trust_threshold: 60,
    cooldown_hours: 24,
  });

  const [trips, setTrips] = useState([]);
  const [selectedTripId, setSelectedTripId] = useState("");
  const [roster, setRoster] = useState([]);
  const [penalties, setPenalties] = useState([]);

  const [routeName, setRouteName] = useState("");
  const [departureTime, setDepartureTime] = useState("");
  const [capacity, setCapacity] = useState(2);

  const today = new Date();
  const past = new Date(today);
  past.setDate(today.getDate() - 30);
  const next = new Date(today);
  next.setDate(today.getDate() + 7);

  const [repStart, setRepStart] = useState(past.toISOString().split("T")[0]);
  const [repEnd, setRepEnd] = useState(next.toISOString().split("T")[0]);
  const [report, setReport] = useState([]);

  const loadRoster = useCallback(async (tripId) => {
    if (!tripId) {
      setRoster([]);
      return;
    }
    const res = await apiRequest(`/api/bookings/roster/${tripId}`);
    setRoster(res.roster);
  }, []);

  const loadReport = useCallback(async (start, end) => {
    const res = await apiRequest(
      `/api/admin/report?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}`,
    );
    setReport(res.report);
  }, []);

  useEffect(() => {
    async function loadAdminData() {
      try {
        const [overviewRes, tripsRes] = await Promise.all([
          apiRequest("/api/admin/overview"),
          apiRequest("/api/trips"),
        ]);

        setSettings(overviewRes.settings);
        setPenalties(overviewRes.penalties);
        setTrips(tripsRes.trips);

        const activeTripId =
          selectedTripId &&
          tripsRes.trips.some((t) => String(t.id) === String(selectedTripId))
            ? selectedTripId
            : tripsRes.trips[0]?.id || "";

        setSelectedTripId(String(activeTripId));
        await loadRoster(activeTripId);
        await loadReport(repStart, repEnd);
      } catch (err) {
        notify(err.message, "error");
      }
    }
    loadAdminData();
  }, [refreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTripChange = async (e) => {
    const id = e.target.value;
    setSelectedTripId(id);
    try {
      await loadRoster(id);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      const res = await apiRequest("/api/admin/settings", {
        method: "POST",
        body: settings,
      });
      notify(res.message, "success");
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleCreateTrip = async (e) => {
    e.preventDefault();
    try {
      const res = await apiRequest("/api/trips", {
        method: "POST",
        body: {
          route_name: routeName,
          departure_time: departureTime,
          capacity,
        },
      });
      notify(res.message, "success");
      setRouteName("");
      onRefresh();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleCheckIn = async (bookingId) => {
    try {
      const res = await apiRequest("/api/bookings/checkin", {
        method: "POST",
        body: { booking_id: bookingId },
      });
      notify(res.message, "success");
      await loadRoster(selectedTripId);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleCancelTrip = async () => {
    if (!selectedTripId || !window.confirm("Mark this trip as CANCELLED?"))
      return;
    try {
      const res = await apiRequest(`/api/trips/${selectedTripId}/cancel`, {
        method: "POST",
      });
      notify(res.message, "success");
      onRefresh();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleReversePenalty = async (penaltyId) => {
    const note = window.prompt(
      "Enter documented exception reason (e.g., Bus breakdown / Trip cancelled):",
    );
    if (note === null) return;
    try {
      const res = await apiRequest("/api/admin/reverse-penalty", {
        method: "POST",
        body: { penalty_id: penaltyId, reversal_note: note },
      });
      notify(res.message, "success");
      onRefresh();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleGenerateReport = async (e) => {
    e.preventDefault();
    try {
      await loadReport(repStart, repEnd);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  return (
    <>
      {/* 1. Configurable Rules */}
      <section className="card">
        <h2>Configurable System Rules</h2>
        <form onSubmit={handleSaveSettings}>
          <div className="form-grid">
            <div className="form-group">
              <label>Cancel Cutoff (mins before dep.) [FR-G7-01]</label>
              <input
                type="number"
                min="0"
                required
                value={settings.cancel_cutoff_mins}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    cancel_cutoff_mins: e.target.value,
                  })
                }
              />
            </div>
            <div className="form-group">
              <label>Late-Cancel Window (mins) [FR-G7-08]</label>
              <input
                type="number"
                min="0"
                required
                value={settings.late_cancel_window_mins}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    late_cancel_window_mins: e.target.value,
                  })
                }
              />
            </div>
            <div className="form-group">
              <label>Check-In Grace (mins after dep.) [FR-G7-03]</label>
              <input
                type="number"
                min="0"
                required
                value={settings.checkin_grace_mins}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    checkin_grace_mins: e.target.value,
                  })
                }
              />
            </div>
            <div className="form-group">
              <label>No-Show Penalty (points) [FR-G7-04]</label>
              <input
                type="number"
                min="1"
                required
                value={settings.noshow_penalty_pts}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    noshow_penalty_pts: e.target.value,
                  })
                }
              />
            </div>
            <div className="form-group">
              <label>Min Trust Threshold (pts) [FR-G7-05]</label>
              <input
                type="number"
                min="0"
                max="100"
                required
                value={settings.min_trust_threshold}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    min_trust_threshold: e.target.value,
                  })
                }
              />
            </div>
            <div className="form-group">
              <label>Cooldown Period (hours) [FR-G7-05]</label>
              <input
                type="number"
                min="1"
                required
                value={settings.cooldown_hours}
                onChange={(e) =>
                  setSettings({ ...settings, cooldown_hours: e.target.value })
                }
              />
            </div>
          </div>
          <button type="submit">Save Rules</button>
        </form>
      </section>

      {/* 2. Create Trip & Manage Trip Roster / Check-In */}
      <div className="grid-2">
        <section className="card">
          <h2>Create New Bus Trip</h2>
          <form onSubmit={handleCreateTrip}>
            <div className="form-group">
              <label>Route Name</label>
              <input
                type="text"
                required
                placeholder="Campus Gate -> Railway Station"
                value={routeName}
                onChange={(e) => setRouteName(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label>Departure Date & Time</label>
              <input
                type="datetime-local"
                required
                value={departureTime}
                onChange={(e) => setDepartureTime(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label>Seat Capacity (use 2 for quick waitlist demo)</label>
              <input
                type="number"
                min="1"
                required
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </div>
            <button type="submit" className="btn-success">
              Add Trip
            </button>
          </form>
        </section>

        <section className="card">
          <h2>Trip Roster & Rider Check-In (FR-G7-03)</h2>
          <div className="form-group" style={{ display: "flex", gap: 8 }}>
            <select value={selectedTripId} onChange={handleTripChange}>
              {trips.map((t) => (
                <option key={t.id} value={t.id}>
                  #{t.id} {t.route_name} ({t.departure_time}) [{t.status}]
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-sm btn-danger"
              onClick={handleCancelTrip}
            >
              Cancel Trip
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Trust</th>
                <th>Status</th>
                <th>Check-In</th>
              </tr>
            </thead>
            <tbody>
              {roster.length === 0 ? (
                <tr>
                  <td colSpan="4" className="muted">
                    No bookings for this trip yet.
                  </td>
                </tr>
              ) : (
                roster.map((r) => (
                  <tr key={r.booking_id}>
                    <td>
                      {r.name} <span className="muted">({r.student_id})</span>
                    </td>
                    <td>{r.trust_score}</td>
                    <td>
                      <span className={`badge badge-${r.status}`}>
                        {r.status}
                      </span>
                    </td>
                    <td>
                      {r.status === "CONFIRMED" ? (
                        <button
                          className="btn-sm btn-success"
                          onClick={() => handleCheckIn(r.booking_id)}
                        >
                          Mark Checked-In
                        </button>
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
      </div>

      {/* 3. Penalty Log & Manual Exception Reversal (FR-G7-06) */}
      <section className="card">
        <h2>No-Show Penalties & Exception Reversals (FR-G7-06)</h2>
        <table>
          <thead>
            <tr>
              <th>Student</th>
              <th>Current Score</th>
              <th>Deducted</th>
              <th>Reason</th>
              <th>Status / Note</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {penalties.length === 0 ? (
              <tr>
                <td colSpan="6" className="muted">
                  No penalties recorded yet.
                </td>
              </tr>
            ) : (
              penalties.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.student_name}{" "}
                    <span className="muted">({p.student_id})</span>
                  </td>
                  <td>
                    <strong>{p.trust_score}</strong>
                  </td>
                  <td>-{p.points_deducted} pts</td>
                  <td>{p.reason}</td>
                  <td>
                    <span className={`badge badge-${p.status}`}>
                      {p.status}
                    </span>
                    {p.reversal_note && (
                      <div className="muted" style={{ marginTop: 4 }}>
                        Note: {p.reversal_note}
                      </div>
                    )}
                  </td>
                  <td>
                    {p.status === "ACTIVE" ? (
                      <button
                        className="btn-sm btn-warning"
                        onClick={() => handleReversePenalty(p.id)}
                      >
                        Reverse Penalty
                      </button>
                    ) : (
                      <span className="muted">Reversed</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {/* 4. Rider No-Show & Late-Cancellation Report (FR-G7-08) */}
      <section className="card">
        <h2>Rider No-Show & Late-Cancellation Rate Report (FR-G7-08)</h2>
        <form
          onSubmit={handleGenerateReport}
          style={{
            display: "flex",
            gap: 12,
            alignItems: "flex-end",
            flexWrap: "wrap",
            marginBottom: 14,
          }}
        >
          <div>
            <label>From Date</label>
            <input
              type="date"
              required
              value={repStart}
              onChange={(e) => setRepStart(e.target.value)}
            />
          </div>
          <div>
            <label>To Date</label>
            <input
              type="date"
              required
              value={repEnd}
              onChange={(e) => setRepEnd(e.target.value)}
            />
          </div>
          <button type="submit">Generate Report</button>
        </form>

        <table>
          <thead>
            <tr>
              <th>Rank</th>
              <th>Student</th>
              <th>Total Trips</th>
              <th>No-Shows (Rate)</th>
              <th>Late Cancels (Rate)</th>
              <th>Combined Violation Rate</th>
              <th>Trust Score</th>
            </tr>
          </thead>
          <tbody>
            {report.length === 0 ? (
              <tr>
                <td colSpan="7" className="muted">
                  No booking activity in the selected date range.
                </td>
              </tr>
            ) : (
              report.map((row, idx) => (
                <tr key={row.id}>
                  <td>#{idx + 1}</td>
                  <td>
                    <strong>{row.name}</strong>{" "}
                    <span className="muted">({row.student_id})</span>
                  </td>
                  <td>{row.total_bookings}</td>
                  <td>
                    {row.no_show_count} (<strong>{row.no_show_rate}%</strong>)
                  </td>
                  <td>
                    {row.late_cancel_count} (
                    <strong>{row.late_cancel_rate}%</strong>)
                  </td>
                  <td>
                    <strong>{row.combined_rate}%</strong>
                  </td>
                  <td>{row.trust_score}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </>
  );
}
