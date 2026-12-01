const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const { pool, seedDemoUsers, requireAuth } = require('./db');
const {
    getSystemSettings,
    syncExpiredTrips,
    cancelBookingAndPromote,
    reverseNoShowPenalty,
} = require('./ruleEngine');

const app = express();
const PORT = Number(process.env.PORT || 5000);

app.use(express.json());
app.use(
    session({
        secret: process.env.SESSION_SECRET || 'university_bus_secret_key_2026',
        resave: false,
        saveUninitialized: false,
        cookie: { httpOnly: true, sameSite: 'lax' },
    })
);

// ==================== AUTH ROUTES ====================

app.post('/api/auth/register', async (req, res) => {
    try {
        const name = (req.body.name || '').trim();
        const studentId = (req.body.student_id || '').trim();
        const email = (req.body.email || '').trim().toLowerCase();
        const password = req.body.password || '';

        if (!name || !studentId || !email || password.length < 4) {
            return res.status(400).json({
                success: false,
                message: 'All fields are required (password min 4 chars).',
            });
        }

        const dup = await pool.query('SELECT id FROM users WHERE email = $1 OR student_id = $2', [
            email,
            studentId,
        ]);
        if (dup.rows.length > 0) {
            return res.status(409).json({
                success: false,
                message: 'Email or Student ID is already registered.',
            });
        }

        const hash = await bcrypt.hash(password, 10);
        const { rows } = await pool.query(
            `INSERT INTO users (name, student_id, email, password_hash, role, trust_score)
             VALUES ($1, $2, $3, $4, 'STUDENT', 100)
             RETURNING id, name, student_id, email, role`,
            [name, studentId, email, hash]
        );

        req.session.user = rows[0];
        res.json({ success: true, user: rows[0] });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const email = (req.body.email || '').trim().toLowerCase();
        const password = req.body.password || '';

        const { rows } = await pool.query(
            'SELECT id, name, student_id, email, password_hash, role FROM users WHERE email = $1',
            [email]
        );
        const user = rows[0];

        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            return res.status(401).json({ success: false, message: 'Invalid email or password.' });
        }

        delete user.password_hash;
        req.session.user = user;
        res.json({ success: true, user });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/auth/logout', (req, res) => {
    req.session.destroy(() => {
        res.json({ success: true });
    });
});

app.get('/api/auth/me', requireAuth(), async (req, res) => {
    try {
        await syncExpiredTrips(pool);
        const userId = req.session.user.id;

        const { rows: uRows } = await pool.query(
            `SELECT id, name, student_id, email, role, trust_score,
                    TO_CHAR(cooldown_until, 'YYYY-MM-DD HH24:MI:SS') AS cooldown_until,
                    (cooldown_until IS NOT NULL AND cooldown_until > NOW()) AS is_restricted
             FROM users
             WHERE id = $1`,
            [userId]
        );

        const { rows: penalties } = await pool.query(
            `SELECT id, points_deducted, reason, status, reversal_note,
                    TO_CHAR(created_at, 'YYYY-MM-DD HH24:MI') AS created_at,
                    TO_CHAR(reversed_at, 'YYYY-MM-DD HH24:MI') AS reversed_at
             FROM penalty_logs
             WHERE user_id = $1
             ORDER BY created_at DESC, id DESC`,
            [userId]
        );

        const settings = await getSystemSettings(pool);
        res.json({ success: true, user: uRows[0], penalties, settings });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==================== TRIPS ROUTES ====================

app.get('/api/trips', requireAuth(), async (req, res) => {
    try {
        await syncExpiredTrips(pool);
        const settings = await getSystemSettings(pool);
        const cutoffMins = Number(settings.cancel_cutoff_mins);
        const userId = req.session.user.id;

        const { rows: trips } = await pool.query(
            `SELECT t.id, t.route_name, t.capacity, t.status,
                    TO_CHAR(t.departure_time, 'YYYY-MM-DD HH24:MI') AS departure_time,
                    TO_CHAR(t.departure_time - MAKE_INTERVAL(mins => $1), 'YYYY-MM-DD HH24:MI') AS cancel_deadline,
                    (t.status = 'SCHEDULED' AND t.departure_time > NOW()) AS is_bookable,
                    (
                        SELECT COUNT(*)::int FROM bookings b
                        WHERE b.trip_id = t.id AND b.status IN ('CONFIRMED', 'CHECKED_IN', 'NO_SHOW')
                    ) AS occupied_seats,
                    (
                        SELECT COUNT(*)::int FROM bookings b
                        WHERE b.trip_id = t.id AND b.status = 'WAITLISTED'
                    ) AS waitlist_count
             FROM trips t
             ORDER BY t.departure_time ASC, t.id DESC`,
            [cutoffMins]
        );

        for (const trip of trips) {
            trip.available_seats = Math.max(0, trip.capacity - trip.occupied_seats);
            const { rows: myRows } = await pool.query(
                `SELECT id, status FROM bookings
                 WHERE trip_id = $1 AND user_id = $2 AND status IN ('CONFIRMED', 'WAITLISTED', 'CHECKED_IN')
                 LIMIT 1`,
                [trip.id, userId]
            );
            trip.my_booking = myRows[0] || null;
        }

        res.json({ success: true, trips });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/trips', requireAuth('ADMIN'), async (req, res) => {
    try {
        const routeName = (req.body.route_name || '').trim();
        const depRaw = (req.body.departure_time || '').trim();
        const capacity = Number(req.body.capacity || 0);

        if (!routeName || !depRaw || capacity < 1) {
            return res.status(400).json({
                success: false,
                message: 'Route name, departure time, and capacity (>= 1) are required.',
            });
        }

        // Normalize HTML datetime-local "YYYY-MM-DDTHH:mm" to "YYYY-MM-DD HH:mm:ss"
        const formattedDep = depRaw.replace('T', ' ');
        await pool.query(
            `INSERT INTO trips (route_name, departure_time, capacity, status)
             VALUES ($1, $2::timestamp, $3, 'SCHEDULED')`,
            [routeName, formattedDep, capacity]
        );

        res.json({ success: true, message: 'Trip created successfully.' });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

app.post('/api/trips/:id/cancel', requireAuth('ADMIN'), async (req, res) => {
    try {
        const tripId = Number(req.params.id);
        await pool.query(`UPDATE trips SET status = 'CANCELLED' WHERE id = $1`, [tripId]);
        res.json({ success: true, message: 'Trip marked as CANCELLED.' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==================== BOOKINGS ROUTES ====================

app.get('/api/bookings/my', requireAuth(), async (req, res) => {
    try {
        await syncExpiredTrips(pool);
        const settings = await getSystemSettings(pool);
        const cutoffMins = Number(settings.cancel_cutoff_mins);
        const lateWindowMins = Number(settings.late_cancel_window_mins);
        const userId = req.session.user.id;

        const { rows: bookings } = await pool.query(
            `SELECT b.id, b.trip_id, b.status, b.is_late_cancel, b.created_at,
                    t.route_name, t.status AS trip_status,
                    TO_CHAR(t.departure_time, 'YYYY-MM-DD HH24:MI') AS departure_time,
                    TO_CHAR(t.departure_time - MAKE_INTERVAL(mins => $1), 'YYYY-MM-DD HH24:MI') AS cancel_deadline,
                    (
                        b.status = 'WAITLISTED'
                        OR (
                            b.status = 'CONFIRMED'
                            AND t.status = 'SCHEDULED'
                            AND NOW() <= (t.departure_time - MAKE_INTERVAL(mins => $1))
                        )
                    ) AS can_cancel,
                    (
                        b.status = 'CONFIRMED'
                        AND NOW() > (t.departure_time - MAKE_INTERVAL(mins => $2))
                        AND NOW() <= (t.departure_time - MAKE_INTERVAL(mins => $1))
                    ) AS in_late_window
             FROM bookings b
             INNER JOIN trips t ON b.trip_id = t.id
             WHERE b.user_id = $3
             ORDER BY t.departure_time DESC, b.id DESC`,
            [cutoffMins, cutoffMins + lateWindowMins, userId]
        );

        for (const b of bookings) {
            b.waitlist_pos = null;
            if (b.status === 'WAITLISTED') {
                const { rows: posRows } = await pool.query(
                    `SELECT COUNT(*)::int AS pos
                     FROM bookings
                     WHERE trip_id = $1 AND status = 'WAITLISTED'
                       AND (created_at < $2 OR (created_at = $2 AND id <= $3))`,
                    [b.trip_id, b.created_at, b.id]
                );
                b.waitlist_pos = posRows[0].pos;
            }
        }

        res.json({ success: true, bookings });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.get('/api/bookings/roster/:tripId', requireAuth('ADMIN'), async (req, res) => {
    try {
        await syncExpiredTrips(pool);
        const tripId = Number(req.params.tripId);

        const { rows: roster } = await pool.query(
            `SELECT b.id AS booking_id, b.status, b.is_late_cancel,
                    u.id AS user_id, u.name, u.student_id, u.email, u.trust_score
             FROM bookings b
             INNER JOIN users u ON b.user_id = u.id
             WHERE b.trip_id = $1
             ORDER BY CASE b.status
                 WHEN 'CONFIRMED' THEN 1
                 WHEN 'CHECKED_IN' THEN 2
                 WHEN 'WAITLISTED' THEN 3
                 WHEN 'NO_SHOW' THEN 4
                 ELSE 5
             END, b.created_at ASC, b.id ASC`,
            [tripId]
        );

        res.json({ success: true, roster });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/bookings/book', requireAuth('STUDENT'), async (req, res) => {
    const tripId = Number(req.body.trip_id || 0);
    const userId = req.session.user.id;
    const client = await pool.connect();

    try {
        await syncExpiredTrips(pool);
        await client.query('BEGIN');

        const settings = await getSystemSettings(client);
        const threshold = Number(settings.min_trust_threshold);

        const { rows: uRows } = await client.query(
            `SELECT trust_score,
                    TO_CHAR(cooldown_until, 'YYYY-MM-DD HH24:MI:SS') AS cooldown_until,
                    (cooldown_until IS NOT NULL AND cooldown_until > NOW()) AS is_restricted
             FROM users WHERE id = $1 FOR UPDATE`,
            [userId]
        );
        const rider = uRows[0];

        if (rider.is_restricted) {
            throw new Error(`Booking restricted due to low trust score until ${rider.cooldown_until}.`);
        }
        if (Number(rider.trust_score) < threshold) {
            throw new Error(
                `Your trust score (${rider.trust_score}) is below the minimum required (${threshold}).`
            );
        }

        const { rows: tRows } = await client.query(
            `SELECT id, capacity, status, (departure_time > NOW()) AS is_future
             FROM trips WHERE id = $1 FOR UPDATE`,
            [tripId]
        );
        const trip = tRows[0];

        if (!trip || trip.status !== 'SCHEDULED' || !trip.is_future) {
            throw new Error('This trip is no longer open for booking.');
        }

        const { rows: dupRows } = await client.query(
            `SELECT id FROM bookings
             WHERE trip_id = $1 AND user_id = $2 AND status IN ('CONFIRMED', 'WAITLISTED', 'CHECKED_IN')
             FOR UPDATE`,
            [tripId, userId]
        );
        if (dupRows.length > 0) {
            throw new Error('You already have an active booking or waitlist entry on this trip.');
        }

        const { rows: occRows } = await client.query(
            `SELECT COUNT(*)::int AS occupied FROM bookings
             WHERE trip_id = $1 AND status IN ('CONFIRMED', 'CHECKED_IN', 'NO_SHOW')`,
            [tripId]
        );

        const assignedStatus = occRows[0].occupied < Number(trip.capacity) ? 'CONFIRMED' : 'WAITLISTED';
        await client.query(
            `INSERT INTO bookings (trip_id, user_id, status) VALUES ($1, $2, $3)`,
            [tripId, userId, assignedStatus]
        );

        await client.query('COMMIT');
        const message =
            assignedStatus === 'CONFIRMED'
                ? 'Seat confirmed! Remember to check in before departure.'
                : 'Bus is full. You have been added to the waitlist.';

        res.json({ success: true, status: assignedStatus, message });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ success: false, message: err.message });
    } finally {
        client.release();
    }
});

app.post('/api/bookings/cancel', requireAuth('STUDENT'), async (req, res) => {
    try {
        await syncExpiredTrips(pool);
        const bookingId = Number(req.body.booking_id || 0);
        const result = await cancelBookingAndPromote(pool, bookingId, req.session.user.id);

        let message = 'Booking cancelled.';
        if (result.promoted_user_id !== null) {
            message += ' The freed seat was automatically assigned to the next waitlisted rider.';
        }
        res.json({ success: true, message, data: result });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

app.post('/api/bookings/checkin', requireAuth('ADMIN'), async (req, res) => {
    try {
        const bookingId = Number(req.body.booking_id || 0);
        const result = await pool.query(
            `UPDATE bookings SET status = 'CHECKED_IN' WHERE id = $1 AND status = 'CONFIRMED'`,
            [bookingId]
        );
        if (result.rowCount === 0) {
            return res.status(400).json({
                success: false,
                message: 'Only CONFIRMED bookings can be checked in.',
            });
        }
        res.json({ success: true, message: 'Rider checked in successfully.' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/bookings/sync', requireAuth('ADMIN'), async (req, res) => {
    try {
        const processed = await syncExpiredTrips(pool);
        res.json({
            success: true,
            message: `Sync complete. ${processed} expired booking(s) marked as No-show.`,
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==================== ADMIN ROUTES ====================

app.get('/api/admin/overview', requireAuth('ADMIN'), async (req, res) => {
    try {
        await syncExpiredTrips(pool);
        const settings = await getSystemSettings(pool);

        const { rows: penalties } = await pool.query(
            `SELECT p.id, p.user_id, p.booking_id, p.points_deducted, p.reason,
                    p.status, p.reversal_note,
                    TO_CHAR(p.created_at, 'YYYY-MM-DD HH24:MI') AS created_at,
                    u.name AS student_name, u.student_id, u.trust_score
             FROM penalty_logs p
             INNER JOIN users u ON p.user_id = u.id
             ORDER BY CASE p.status WHEN 'ACTIVE' THEN 1 ELSE 2 END, p.created_at DESC, p.id DESC`
        );

        res.json({ success: true, settings, penalties });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/settings', requireAuth('ADMIN'), async (req, res) => {
    try {
        const cancelCutoff = Math.max(0, Number(req.body.cancel_cutoff_mins ?? 30));
        const lateWindow = Math.max(0, Number(req.body.late_cancel_window_mins ?? 60));
        const checkinGrace = Math.max(0, Number(req.body.checkin_grace_mins ?? 15));
        const penaltyPts = Math.max(1, Number(req.body.noshow_penalty_pts ?? 25));
        const minThreshold = Math.max(0, Math.min(100, Number(req.body.min_trust_threshold ?? 60)));
        const cooldownHrs = Math.max(1, Number(req.body.cooldown_hours ?? 24));

        await pool.query(
            `UPDATE system_settings
             SET cancel_cutoff_mins = $1,
                 late_cancel_window_mins = $2,
                 checkin_grace_mins = $3,
                 noshow_penalty_pts = $4,
                 min_trust_threshold = $5,
                 cooldown_hours = $6
             WHERE id = 1`,
            [cancelCutoff, lateWindow, checkinGrace, penaltyPts, minThreshold, cooldownHrs]
        );

        res.json({ success: true, message: 'System rules updated.' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/reverse-penalty', requireAuth('ADMIN'), async (req, res) => {
    try {
        const penaltyId = Number(req.body.penalty_id || 0);
        const reversalNote = req.body.reversal_note || '';
        const result = await reverseNoShowPenalty(pool, penaltyId, reversalNote);

        res.json({
            success: true,
            message: `Penalty reversed. Student's trust score restored to ${result.restored_score}.`,
        });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
});

app.get('/api/admin/report', requireAuth('ADMIN'), async (req, res) => {
    try {
        await syncExpiredTrips(pool);
        const startDate = req.query.start_date || '2000-01-01';
        const endDate = req.query.end_date || '2099-12-31';

        const { rows: report } = await pool.query(
            `SELECT u.id, u.name, u.student_id, u.email, u.trust_score,
                    COUNT(b.id)::int AS total_bookings,
                    SUM(CASE WHEN b.status = 'NO_SHOW' THEN 1 ELSE 0 END)::int AS no_show_count,
                    SUM(CASE WHEN b.status = 'CANCELLED' AND b.is_late_cancel = TRUE THEN 1 ELSE 0 END)::int AS late_cancel_count,
                    SUM(CASE WHEN b.status = 'NO_SHOW' OR (b.status = 'CANCELLED' AND b.is_late_cancel = TRUE) THEN 1 ELSE 0 END)::int AS violation_count,
                    ROUND(
                        (SUM(CASE WHEN b.status = 'NO_SHOW' THEN 1 ELSE 0 END)::numeric / NULLIF(COUNT(b.id), 0)) * 100,
                        1
                    ) AS no_show_rate,
                    ROUND(
                        (SUM(CASE WHEN b.status = 'CANCELLED' AND b.is_late_cancel = TRUE THEN 1 ELSE 0 END)::numeric / NULLIF(COUNT(b.id), 0)) * 100,
                        1
                    ) AS late_cancel_rate,
                    ROUND(
                        (SUM(CASE WHEN b.status = 'NO_SHOW' OR (b.status = 'CANCELLED' AND b.is_late_cancel = TRUE) THEN 1 ELSE 0 END)::numeric / NULLIF(COUNT(b.id), 0)) * 100,
                        1
                    ) AS combined_rate
             FROM users u
             INNER JOIN bookings b ON b.user_id = u.id
             INNER JOIN trips t ON b.trip_id = t.id
             WHERE u.role = 'STUDENT'
               AND b.status IN ('CONFIRMED', 'CHECKED_IN', 'NO_SHOW', 'CANCELLED')
               AND t.departure_time BETWEEN ($1 || ' 00:00:00')::timestamp AND ($2 || ' 23:59:59')::timestamp
             GROUP BY u.id, u.name, u.student_id, u.email, u.trust_score
             ORDER BY combined_rate DESC, violation_count DESC, no_show_count DESC, u.trust_score ASC`,
            [startDate, endDate]
        );

        res.json({ success: true, report });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

seedDemoUsers()
    .then(() => {
        app.listen(PORT, () => {
            console.log(`Server running on http://localhost:${PORT}`);
        });
    })
    .catch((err) => {
        console.error('Failed to initialize database:', err);
        process.exit(1);
    });