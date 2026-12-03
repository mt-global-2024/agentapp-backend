const jwt = require('jsonwebtoken');

/**
 * Middleware to authenticate a user via JWT stateless tokens.
 * Extracts the token and UID, verifies signature, and attaches
 * session data (uid, bankId, email) directly to the req object.
 */
const authenticateAndGetBankId = async (req, res, next) => {
    const { cstAuthToken } = req.body;
    let uid = req.body.uid;

    if (!cstAuthToken) {
        console.warn('🔑 Auth failed: Missing cstAuthToken');
        return res.send({ message: 'bad request' });
    }

    try {
        const jwtSecret = process.env.JWT_SECRET || 'GS3_Agent_Backend_SecretKey_2026';
        const decoded = jwt.verify(cstAuthToken, jwtSecret);

        if (!uid) {
            uid = decoded.uid;
            req.body.uid = uid;
        }

        // Safety check to ensure the token matches the requested UID
        if (decoded.uid !== uid) {
            console.warn(`🔑 Auth failed: Token UID (${decoded.uid}) does not match requested UID (${uid})`);
            return res.send({ message: 'Unauthorized Request. Please login again.' });
        }

        // Attach parsed session details to request for down-stream controllers/services
        req.uid = decoded.uid;
        req.bankId = decoded.bankId;
        req.email = decoded.email;

        next();
    } catch (e) {
        console.error('🔑 Auth verification error:', e.message);
        return res.send({ message: 'Unauthorized Request. Please login again.' });
    }
};

module.exports = authenticateAndGetBankId;