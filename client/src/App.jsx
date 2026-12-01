import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "./api";
import AdminConsole from "./components/AdminConsole";
import AuthPage from "./components/AuthPage";
import StudentPortal from "./components/StudentPortal";

export default function App() {
  const [sessionData, setSessionData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const notify = useCallback((message, type = "success") => {
    setBanner({ message, type });
    setTimeout(() => setBanner(null), 6000);
  }, []);

  const fetchSession = useCallback(async () => {
    try {
      const data = await apiRequest("/api/auth/me");
      setSessionData(data);
    } catch {
      setSessionData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSession();
  }, [fetchSession, refreshTick]);

  const triggerRefresh = () => setRefreshTick((t) => t + 1);

  const handleLogout = async () => {
    await apiRequest("/api/auth/logout", { method: "POST" });
    setSessionData(null);
    setBanner(null);
  };

  const handleSyncNow = async () => {
    try {
      const res = await apiRequest("/api/bookings/sync", { method: "POST" });
      notify(res.message, "success");
      triggerRefresh();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  if (loading) {
    return <div className="container">Loading...</div>;
  }

  const user = sessionData?.user || null;

  return (
    <>
      <header className="topbar">
        <h1>
          {!user
            ? "University Bus Seat Allocation System"
            : user.role === "ADMIN"
              ? "Transport Admin Console"
              : "Student Rider Portal"}
        </h1>

        {user && (
          <div className="topbar-right">
            {user.role === "STUDENT" && (
              <>
                <span>
                  {user.name} ({user.student_id})
                </span>
                <span className="badge badge-SCORE">
                  Trust Score: {user.trust_score} / 100
                </span>
              </>
            )}

            {user.role === "ADMIN" && (
              <button className="btn-sm btn-warning" onClick={handleSyncNow}>
                Process Expired Check-Ins Now (FR-G7-03)
              </button>
            )}

            <button className="btn-sm btn-outline" onClick={triggerRefresh}>
              Refresh
            </button>
            <button className="btn-sm btn-danger" onClick={handleLogout}>
              Logout
            </button>
          </div>
        )}
      </header>

      <main className="container">
        {banner && (
          <div className={`alert alert-${banner.type}`}>{banner.message}</div>
        )}

        {!user && <AuthPage onAuthenticated={triggerRefresh} notify={notify} />}

        {user && user.role === "STUDENT" && (
          <StudentPortal
            profile={sessionData.user}
            penalties={sessionData.penalties}
            settings={sessionData.settings}
            refreshTick={refreshTick}
            onRefresh={triggerRefresh}
            notify={notify}
          />
        )}

        {user && user.role === "ADMIN" && (
          <AdminConsole
            refreshTick={refreshTick}
            onRefresh={triggerRefresh}
            notify={notify}
          />
        )}
      </main>
    </>
  );
}
