DROP TABLE IF EXISTS penalty_logs CASCADE;
DROP TABLE IF EXISTS bookings CASCADE;
DROP TABLE IF EXISTS trips CASCADE;
DROP TABLE IF EXISTS system_settings CASCADE;
DROP TABLE IF EXISTS users CASCADE;

-- 1. Users (Students & Transport Admins)
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    student_id VARCHAR(30) NULL UNIQUE,
    email VARCHAR(120) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(10) NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('STUDENT', 'ADMIN')),
    trust_score INT NOT NULL DEFAULT 100,
    cooldown_until TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. Admin-Configurable Rules (FR-G7-01, FR-G7-03, FR-G7-04, FR-G7-05, FR-G7-08)
CREATE TABLE system_settings (
    id SMALLINT PRIMARY KEY,
    cancel_cutoff_mins INT NOT NULL DEFAULT 30,
    late_cancel_window_mins INT NOT NULL DEFAULT 60,
    checkin_grace_mins INT NOT NULL DEFAULT 15,
    noshow_penalty_pts INT NOT NULL DEFAULT 25,
    min_trust_threshold INT NOT NULL DEFAULT 60,
    cooldown_hours INT NOT NULL DEFAULT 24
);

-- 3. Bus Trips
CREATE TABLE trips (
    id SERIAL PRIMARY KEY,
    route_name VARCHAR(120) NOT NULL,
    departure_time TIMESTAMP NOT NULL,
    capacity INT NOT NULL DEFAULT 40 CHECK (capacity >= 1),
    status VARCHAR(15) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'CANCELLED')),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 4. Seat Bookings & FIFO Waitlist (FR-G7-01, FR-G7-02, FR-G7-03, FR-G7-08)
CREATE TABLE bookings (
    id SERIAL PRIMARY KEY,
    trip_id INT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(15) NOT NULL DEFAULT 'CONFIRMED'
        CHECK (status IN ('CONFIRMED', 'WAITLISTED', 'CHECKED_IN', 'NO_SHOW', 'CANCELLED')),
    is_late_cancel BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cancelled_at TIMESTAMP NULL DEFAULT NULL
);

-- 5. Penalty & Reversal Audit Log (FR-G7-04, FR-G7-06, FR-G7-07)
CREATE TABLE penalty_logs (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    booking_id INT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    points_deducted INT NOT NULL,
    reason VARCHAR(255) NOT NULL,
    status VARCHAR(15) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVERSED')),
    reversal_note TEXT NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reversed_at TIMESTAMP NULL DEFAULT NULL
);

-- Seed Default Configuration
INSERT INTO system_settings (
    id, cancel_cutoff_mins, late_cancel_window_mins, checkin_grace_mins,
    noshow_penalty_pts, min_trust_threshold, cooldown_hours
) VALUES (1, 30, 60, 15, 25, 60, 24);

-- Seed Sample Trips (Small 2-seat trip for quick waitlist demo)
INSERT INTO trips (route_name, departure_time, capacity, status) VALUES
('Campus Gate -> City Center (Morning Express)', NOW() + INTERVAL '2 hours', 2, 'SCHEDULED'),
('City Center -> Campus Gate (Evening Return)', NOW() + INTERVAL '5 hours', 30, 'SCHEDULED');