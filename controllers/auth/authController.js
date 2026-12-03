const jwt = require('jsonwebtoken');
const authService = require('../../services/auth/authService');

class AuthController {
    /**
     * Handles agent login verification and returns a signed stateless JWT token.
     */
    async loginSession(req, res) {
        const { uid, cstIDToken } = req.body;

        if (!uid || !cstIDToken) {
            return res.send({ message: 'bad request' });
        }

        try {
            // 1. Verify the ID token via Firebase Admin
            const authSession = await authService.verifyFirebaseToken(cstIDToken);
            const verifiedUid = authSession.uid;

            if (verifiedUid !== uid) {
                return res.send({ message: 'Unauthorized Request: UID mismatch.' });
            }

            // 2. Resolve the bankId and email from global organization mapping
            let bankId = authSession.bankId;
            let email = authSession.email;

            // Check global organization bank-users mapping
            const mapping = await authService.getAgentMapping(uid);
            if (mapping) {
                bankId = bankId || mapping.bankId;
                email = email || mapping.email;
            }

            if (!bankId) {
                return res.send({ message: "You don't have access to this application" });
            }

            // 3. Verify organization isActive status (isActive = 1 / '' / undefined is Active, isActive = 0 / '0' / false is Inactive)
            const bankRegistry = await authService.getBankRegistry(bankId);
            if (bankRegistry && (bankRegistry.isActive === 0 || bankRegistry.isActive === '0' || bankRegistry.isActive === false)) {
                return res.send({ message: "Organization account is inactive. Please contact support." });
            }

            // 4. Verify user status and agent app permission in primary organization users collection
            const userRecord = await authService.getUserRecord(bankId, uid);
            if (!userRecord) {
                return res.send({ message: "You don't have access to this application" });
            }

            if (userRecord.status === 'inactive') {
                return res.send({ message: "Your account is inactive. Please contact support." });
            }

            if (userRecord.agentAppPermission !== true) {
                return res.send({ message: "Mobile agent app access is not authorized for your account." });
            }

            // 4. Sign a stateless JWT token containing bankId, uid, and email
            const tokenPayload = {
                uid: verifiedUid,
                bankId: bankId,
                email: email || userRecord.email || ''
            };

            const jwtSecret = process.env.JWT_SECRET || 'GS3_Agent_Backend_SecretKey_2026';
            const sessionToken = jwt.sign(tokenPayload, jwtSecret);

            res.send({
                message: 'success',
                session: sessionToken,
                bankId: bankId,
            });
        } catch (e) {
            console.error('Login session error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    /**
     * Handles agent logout (client simply deletes token, return success).
     */
    async logoutSession(req, res) {
        res.send({ message: 'success' });
    }

    /**
     * Retrieves the profile information for the authenticated agent.
     */
    async getUserProfile(req, res) {
        try {
            const profile = await authService.getUserProfile(req.bankId, req.uid);
            if (!profile) {
                return res.send({ message: "You don't have access to this application" });
            }
            res.send({
                message: 'success',
                ...profile
            });
        } catch (e) {
            console.error('Get profile error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    /**
     * Serves the latest version and update requirement configurations.
     */
    async getAppVersion(req, res) {
        res.send({
            message: 'success',
            minBuildNumber: 16, // Force update if app build number is less than this
            latestVersion: '1.1.0', // Updated to force the new major/minor release
            updateUrl: 'https://play.google.com/store/apps/details?id=in.co.eadmin.gs3_itax_agent_app'
        });
    }
}

module.exports = new AuthController();
