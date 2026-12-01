async function getSystemSettings(client) {
    const { rows } = await client.query('SELECT * FROM system_settings WHERE id = 1');
    return (
        rows[0] || {
            cancel_cutoff_mins: 30,
            late_cancel_window_mins: 60,
            checkin_grace_mins: 15,
            noshow_penalty_pts: 25,
            min_trust_threshold: 60,
            cooldown_hours: 24,
        }
    );
}

/**
 * FR-G7-03, FR-G7-04, FR-G7-05:
 * Marks unchecked-in riders as NO_SHOW after grace window, deducts points,
 * logs the penalty, and applies cooldown if below threshold.
 */
async function syncExpiredTrips(pool) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const settings = await getSystemSettings(client);
        const graceMins = Number(settings.checkin_grace_mins);
        const penaltyPts = Number(settings.noshow_penalty_pts);
        const threshold = Number(settings.min_trust_threshold);
        const cooldownHrs = Number(settings.cooldown_hours);

        const { rows: expiredBookings } = await client.query(
            `SELECT b.id AS booking_id, b.user_id, t.route_name,
                    TO_CHAR(t.departure_time, 'YYYY-MM-DD HH24:MI') AS dep_str
             FROM bookings b
             INNER JOIN trips t ON b.trip_id = t.id
             WHERE b.status = 'CONFIRMED'
               AND t.status = 'SCHEDULED'
               AND NOW() > (t.departure_time + MAKE_INTERVAL(mins => $1))
             FOR UPDATE OF b`,
            [graceMins]
        );

        for (const row of expiredBookings) {
            // 1. Mark as NO_SHOW (FR-G7-03)
            await client.query(`UPDATE bookings SET status = 'NO_SHOW' WHERE id = $1`, [row.booking_id]);

            // 2. Calculate new trust score (FR-G7-04)
            const { rows: uRows } = await client.query(
                `SELECT trust_score FROM users WHERE id = $1 FOR UPDATE`,
                [row.user_id]
            );
            const currentScore = Number(uRows[0].trust_score);
            const newScore = Math.max(0, currentScore - penaltyPts);

            // 3. Apply cooldown if below threshold (FR-G7-05)
            await client.query(
                `UPDATE users
                 SET trust_score = $1,
                     cooldown_until = CASE
                         WHEN $1 < $2 THEN NOW() + MAKE_INTERVAL(hours => $3)
                         ELSE cooldown_until
                     END
                 WHERE id = $4`,
                [newScore, threshold, cooldownHrs, row.user_id]
            );

            // 4. Record in penalty log (FR-G7-07)
            const reason = `No-show on ${row.route_name} (${row.dep_str})`;
            await client.query(
                `INSERT INTO penalty_logs (user_id, booking_id, points_deducted, reason, status)
                 VALUES ($1, $2, $3, $4, 'ACTIVE')`,
                [row.user_id, row.booking_id, penaltyPts, reason]
            );
        }

        await client.query('COMMIT');
        return expiredBookings.length;
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

/**
 * FR-G7-01 & FR-G7-02:
 * Cancels a booking before cutoff, flags late cancellation,
 * and promotes the first waitlisted rider (or leaves seat Available).
 */
async function cancelBookingAndPromote(pool, bookingId, userId) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const settings = await getSystemSettings(client);
        const cutoffMins = Number(settings.cancel_cutoff_mins);
        const lateWindowMins = Number(settings.late_cancel_window_mins);

        const { rows } = await client.query(
            `SELECT b.id, b.trip_id, b.user_id, b.status,
                    t.status AS trip_status,
                    (NOW() <= (t.departure_time - MAKE_INTERVAL(mins => $1))) AS within_cutoff,
                    (NOW() > (t.departure_time - MAKE_INTERVAL(mins => $2))) AS is_late
             FROM bookings b
             INNER JOIN trips t ON b.trip_id = t.id
             WHERE b.id = $3 AND b.user_id = $4
             FOR UPDATE OF b`,
            [cutoffMins, cutoffMins + lateWindowMins, bookingId, userId]
        );

        const booking = rows[0];
        if (!booking) {
            throw new Error('Booking not found.');
        }
        if (!['CONFIRMED', 'WAITLISTED'].includes(booking.status)) {
            throw new Error('Only confirmed or waitlisted bookings can be cancelled.');
        }
        if (booking.status === 'CONFIRMED' && !booking.within_cutoff) {
            throw new Error(`Cancellation deadline passed (${cutoffMins} mins before departure).`);
        }

        const wasConfirmed = booking.status === 'CONFIRMED';
        const isLateCancel = wasConfirmed && Boolean(booking.is_late);

        await client.query(
            `UPDATE bookings
             SET status = 'CANCELLED', is_late_cancel = $1, cancelled_at = NOW()
             WHERE id = $2`,
            [isLateCancel, bookingId]
        );

        let promotedUserId = null;

        // Immediately promote next waitlisted rider if one exists (FR-G7-02)
        if (wasConfirmed && booking.trip_status === 'SCHEDULED') {
            const { rows: waitRows } = await client.query(
                `SELECT id, user_id
                 FROM bookings
                 WHERE trip_id = $1 AND status = 'WAITLISTED'
                 ORDER BY created_at ASC, id ASC
                 LIMIT 1
                 FOR UPDATE`,
                [booking.trip_id]
            );

            if (waitRows[0]) {
                await client.query(`UPDATE bookings SET status = 'CONFIRMED' WHERE id = $1`, [waitRows[0].id]);
                promotedUserId = waitRows[0].user_id;
            }
        }

        await client.query('COMMIT');
        return {
            cancelled_booking_id: bookingId,
            is_late_cancel: isLateCancel,
            promoted_user_id: promotedUserId,
        };
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

/**
 * FR-G7-06:
 * Manually reverses an active no-show penalty with a documented exception note
 * and restores trust score / clears cooldown if above threshold.
 */
async function reverseNoShowPenalty(pool, penaltyLogId, reversalNote) {
    const trimmedNote = (reversalNote || '').trim();
    if (!trimmedNote) {
        throw new Error('A documented exception note is required to reverse a penalty.');
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const settings = await getSystemSettings(client);
        const threshold = Number(settings.min_trust_threshold);

        const { rows } = await client.query(
            `SELECT id, user_id, points_deducted, status
             FROM penalty_logs
             WHERE id = $1
             FOR UPDATE`,
            [penaltyLogId]
        );

        const log = rows[0];
        if (!log) {
            throw new Error('Penalty record not found.');
        }
        if (log.status !== 'ACTIVE') {
            throw new Error('This penalty has already been reversed.');
        }

        await client.query(
            `UPDATE penalty_logs
             SET status = 'REVERSED', reversal_note = $1, reversed_at = NOW()
             WHERE id = $2`,
            [trimmedNote, penaltyLogId]
        );

        const { rows: uRows } = await client.query(
            `SELECT trust_score FROM users WHERE id = $1 FOR UPDATE`,
            [log.user_id]
        );
        const restoredScore = Math.min(100, Number(uRows[0].trust_score) + Number(log.points_deducted));

        await client.query(
            `UPDATE users
             SET trust_score = $1,
                 cooldown_until = CASE WHEN $1 >= $2 THEN NULL ELSE cooldown_until END
             WHERE id = $3`,
            [restoredScore, threshold, log.user_id]
        );

        await client.query('COMMIT');
        return { penalty_id: penaltyLogId, restored_score: restoredScore };
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    getSystemSettings,
    syncExpiredTrips,
    cancelBookingAndPromote,
    reverseNoShowPenalty,
};