const express = require('express');
const pool = require('../db/pool');
const { verifyAuditChain } = require('../services/auditLogger');
const { computeWorkloadForecast } = require('../services/forecastingService');

const router = express.Router();

function scopeTeamId(user) {
    return user.role === 'team_leader' ? user.teamId : null;
}

// GET /api/intelligence/forecast — weighted officer capacity & 14/30-day SLA slip forecast
router.get('/forecast', async (req, res) => {
    try {
        const teamId = scopeTeamId(req.user);
        const params = teamId ? [teamId] : [];
        const [officersRes, activeFilesRes, histRes] = await Promise.all([
            pool.query(
                `SELECT id, display_name, officer_classification, team_id
                 FROM users
                 WHERE role = 'officer' AND is_active = TRUE ${teamId ? 'AND team_id = $1' : ''}
                 ORDER BY display_name ASC`,
                params
            ),
            pool.query(
                `SELECT f.id, f.pr_number, f.title, f.process_name, f.officer_id, f.step_started_at,
                        ps.step_name, ps.sla_days, u.display_name AS officer_name,
                        tf.complexity
                 FROM files f
                 JOIN users u ON u.id = f.officer_id
                 LEFT JOIN process_steps ps ON ps.id = f.current_step_id
                 LEFT JOIN triage_files tf ON tf.file_id = f.id
                 WHERE f.status = 'Active' ${teamId ? 'AND u.team_id = $1' : ''}`,
                params
            ),
            pool.query(
                `SELECT f.process_name, ps.step_name, l.sla_met
                 FROM file_step_log l
                 JOIN process_steps ps ON ps.id = l.step_id
                 JOIN files f ON f.id = l.file_id
                 JOIN users u ON u.id = f.officer_id
                 WHERE l.completed_at IS NOT NULL ${teamId ? 'AND u.team_id = $1' : ''}`,
                params
            )
        ]);

        const forecast = computeWorkloadForecast({
            officers: officersRes.rows,
            activeFiles: activeFilesRes.rows,
            historicalSteps: histRes.rows
        });
        res.json(forecast);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/intelligence/audit-chain/verify — cryptographic verification of hash-chained audit_log
router.get('/audit-chain/verify', async (_req, res) => {
    try {
        const verification = await verifyAuditChain(pool);
        res.json(verification);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
