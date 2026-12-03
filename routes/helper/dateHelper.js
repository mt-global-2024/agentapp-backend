/**
 * Date Utility Helper for IST (Asia/Kolkata)
 * Ensures consistent date tracking across the project, 
 * especially in early morning hours (12 AM - 5:30 AM IST).
 */

/**
 * Returns current date in YYYY-MM-DD format based on Asia/Kolkata.
 */
const getSystemDate = () => {
    return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 10);
};

/**
 * Formats a Date object to YYYY-MM-DD in IST.
 */
const formatISTDate = (date) => {
    if (!date) return getSystemDate();
    return new Date(date).toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 10);
};

/**
 * Returns a transaction prefix based on current IST date (YYYYMMDD000).
 */
const getISTTransactionPrefix = (date) => {
    const dStr = date ? new Date(date).toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }) : new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' });
    const yyyy = dStr.slice(0, 4);
    const mm = dStr.slice(5, 7);
    const dd = dStr.slice(8, 10);
    return parseInt(`${yyyy}${mm}${dd}000`);
};

/**
 * Returns current timestamp in a format similar to ISO but in IST.
 * Example: 2024-05-15T17:10:48.123
 */
const getISTISOString = () => {
    const d = new Date();
    const iso = d.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).replace(' ', 'T');
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    return `${iso}.${ms}`;
};

module.exports = {
    getSystemDate,
    formatISTDate,
    getISTTransactionPrefix,
    getISTISOString
};
