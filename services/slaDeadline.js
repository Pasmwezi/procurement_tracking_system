/**
 * Shared SLA deadline calculation with weekend rollover:
 * if a step's raw deadline (startedAt + slaDays) falls on Saturday (6),
 * it rolls forward +2 days to Monday; if Sunday (0), +1 day to Monday.
 */
function calculateSlaDeadline(startedAt, slaDays) {
    if (!startedAt || !(Number(slaDays) > 0)) return null;
    const deadline = new Date(startedAt);
    if (Number.isNaN(deadline.getTime())) return null;
    deadline.setDate(deadline.getDate() + Number(slaDays));
    const dow = deadline.getDay();
    if (dow === 6) deadline.setDate(deadline.getDate() + 2);
    else if (dow === 0) deadline.setDate(deadline.getDate() + 1);
    return deadline;
}

function isStepOverdue(startedAt, slaDays, referenceTime = new Date()) {
    const deadline = calculateSlaDeadline(startedAt, slaDays);
    if (!deadline) return false;
    return new Date(referenceTime).getTime() > deadline.getTime();
}

function isSlaMet(startedAt, completedAt, slaDays) {
    if (!(Number(slaDays) > 0)) return true;
    const deadline = calculateSlaDeadline(startedAt, slaDays);
    if (!deadline || !completedAt) return true;
    return new Date(completedAt).getTime() <= deadline.getTime();
}

module.exports = {
    calculateSlaDeadline,
    isStepOverdue,
    isSlaMet
};
