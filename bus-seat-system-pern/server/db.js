const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const pool = new Pool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || 'bus_seat_system',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
});

async function seedDemoUsers() {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM users');
    if (rows[0].count > 0) return;

    const hash = await bcrypt.hash('password', 10);
    await pool.query(
        `INSERT INTO users (name, student_id, email, password_hash, role, trust_score) VALUES
         ('Transport Admin', NULL, 'admin@university.edu', $1, 'ADMIN', 100),
         ('Alice Rahman', 'CSE-2101', 'alice@student.edu', $1, 'STUDENT', 100),
         ('Bob Hasan', 'CSE-2102', 'bob@student.edu', $1, 'STUDENT', 100),
         ('Charlie Karim', 'CSE-2103', 'charlie@student.edu', $1, 'STUDENT', 75)`,
        [hash]
    );
    console.log('Seeded demo accounts (password: "password")');
}

function requireAuth(requiredRole = null) {
    return (req, res, next) => {
        if (!req.session || !req.session.user) {
            return res.status(401).json({ success: false, message: 'Unauthorized. Please log in.' });
        }
        if (requiredRole && req.session.user.role !== requiredRole) {
            return res.status(403).json({ success: false, message: 'Forbidden. Insufficient privileges.' });
        }
        next();
    };
}

module.exports = { pool, seedDemoUsers, requireAuth };