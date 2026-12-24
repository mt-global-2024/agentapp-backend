/**
 * Formats an iterator ID using prefix, numeric value, and optional totalDigits.
 * Example: prefix="M", value=1, totalDigits=4 -> "M001" (when value=101 -> "M101").
 * Falls back to legacy value-string padding when totalDigits is not set (> 0).
 */
function formatIteratorId(iteratorData, overrideNum) {
    const prefix = String(iteratorData?.prefix || '');
    const rawValue = iteratorData?.value ?? '1';
    const num = overrideNum !== undefined ? Number(overrideNum) : (parseInt(rawValue, 10) || 1);
    const totalDigits = parseInt(iteratorData?.totalDigits, 10) || 0;
    const padLen = totalDigits > 0
        ? Math.max(0, totalDigits - prefix.length)
        : String(rawValue).length;
    return `${prefix}${String(num).padStart(padLen, '0')}`;
}

/**
 * Computes the next stored iterator value after consuming `currentNum`.
 * Stores a clean number when totalDigits is configured, or zero-padded string for legacy configs.
 */
function getNextIteratorValue(iteratorData, nextNum) {
    const totalDigits = parseInt(iteratorData?.totalDigits, 10) || 0;
    if (totalDigits > 0) {
        return Number(nextNum);
    }
    const rawLen = String(iteratorData?.value ?? '1').length;
    return String(nextNum).padStart(rawLen, '0');
}

/**
 * Derives a Savings Account number from the member ID's numeric suffix and the savings iterator prefix.
 * Example: prefix="SV", memberId="M006" -> "SV006".
 * Falls back to formatIteratorId(iteratorData) if memberId has no numeric suffix.
 */
function buildSavingsAccountNumber(iteratorData, memberId) {
    const rawPrefix = String(iteratorData?.prefix || 'SV');
    const cleanPrefix = rawPrefix.replace(/0+$/, '') || rawPrefix;
    const match = String(memberId || '').match(/(\d+)$/);
    if (match && match[1]) {
        return `${cleanPrefix}${match[1]}`;
    }
    return formatIteratorId(iteratorData);
}

module.exports = { formatIteratorId, getNextIteratorValue, buildSavingsAccountNumber };
