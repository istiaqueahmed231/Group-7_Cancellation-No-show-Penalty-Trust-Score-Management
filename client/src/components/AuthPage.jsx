import { useState } from "react";
import { apiRequest } from "../api";

export default function AuthPage({ onAuthenticated, notify }) {
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  const [regName, setRegName] = useState("");
  const [regSid, setRegSid] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPass, setRegPass] = useState("");

  const fillDemo = (email) => {
    setLoginEmail(email);
    setLoginPassword("password");
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    try {
      await apiRequest("/api/auth/login", {
        method: "POST",
        body: { email: loginEmail, password: loginPassword },
      });
      onAuthenticated();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    try {
      await apiRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: regName,
          student_id: regSid,
          email: regEmail,
          password: regPass,
        },
      });
      onAuthenticated();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  return (
    <div className="grid-2">
      <section className="card">
        <h2>Sign In (Student or Transport Admin)</h2>
        <form onSubmit={handleLogin}>
          <div className="form-group">
            <label>Email</label>
            <input
              type="email"
              required
              placeholder="alice@student.edu"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>Password</label>
            <input
              type="password"
              required
              placeholder="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
            />
          </div>
          <button type="submit">Log In</button>
        </form>

        <div
          style={{
            marginTop: 18,
            paddingTop: 12,
            borderTop: "1px solid var(--border)",
          }}
        >
          <p className="muted" style={{ marginBottom: 8 }}>
            Quick Demo Auto-Fill (Password: <code>password</code>):
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-sm btn-warning"
              onClick={() => fillDemo("admin@university.edu")}
            >
              Transport Admin
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={() => fillDemo("alice@student.edu")}
            >
              Alice (100 pts)
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={() => fillDemo("bob@student.edu")}
            >
              Bob (100 pts)
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={() => fillDemo("charlie@student.edu")}
            >
              Charlie (75 pts)
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <h2>New Student Registration</h2>
        <p className="muted" style={{ marginBottom: 12 }}>
          New rider profiles start with a default Trust Score of 100 points.
        </p>
        <form onSubmit={handleRegister}>
          <div className="form-group">
            <label>Full Name</label>
            <input
              type="text"
              required
              placeholder="Nadia Islam"
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>Student ID</label>
            <input
              type="text"
              required
              placeholder="CSE-2104"
              value={regSid}
              onChange={(e) => setRegSid(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>University Email</label>
            <input
              type="email"
              required
              placeholder="nadia@student.edu"
              value={regEmail}
              onChange={(e) => setRegEmail(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>Password</label>
            <input
              type="password"
              required
              minLength={4}
              placeholder="At least 4 characters"
              value={regPass}
              onChange={(e) => setRegPass(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-success">
            Create Student Profile
          </button>
        </form>
      </section>
    </div>
  );
}
