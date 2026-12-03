const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require("firebase-admin/auth");
const { getStorage } = require("firebase-admin/storage");
const db = getFirestore();

class AuthService {
    /**
     * Verifies the Firebase ID token sent by the app.
     */
    async verifyFirebaseToken(idToken) {
        return await getAuth().verifyIdToken(idToken, false);
    }

    /**
     * Retrieves the user bank mapping from the global organization bank-users collection.
     */
    async getAgentMapping(uid) {
        const agentMappingRef = db.collection('admin').doc('organization').collection('bank-users').doc(uid);
        const doc = await agentMappingRef.get();
        return doc.exists ? doc.data() : null;
    }

    /**
     * Retrieves the primary user record from {bankId}/admin/users/{uid}.
     */
    async getUserRecord(bankId, uid) {
        const userRef = db.collection(bankId).doc('admin').collection('users').doc(uid);
        const doc = await userRef.get();
        return doc.exists ? doc.data() : null;
    }

    /**
     * Retrieves the bank registry record from admin/organization/banks/{bankId}.
     */
    async getBankRegistry(bankId) {
        const bankRef = db.collection('admin').doc('organization').collection('banks').doc(bankId);
        const doc = await bankRef.get();
        return doc.exists ? doc.data() : null;
    }

    /**
     * Retrieves the agent profile and associated bank details.
     */
    async getUserProfile(bankId, uid) {
        const bankRegistry = await this.getBankRegistry(bankId);
        if (bankRegistry && (bankRegistry.isActive === 0 || bankRegistry.isActive === '0' || bankRegistry.isActive === false)) {
            return null;
        }

        const userInfoRef = db.collection(bankId).doc('admin').collection('users').doc(uid);
        const userInfo = await userInfoRef.get();
        
        if (!userInfo.exists) {
            return null;
        }

        const userData = userInfo.data() || {};

        // Security check: verify user is active and has agentAppPermission
        if (userData.status === 'inactive' || userData.agentAppPermission !== true) {
            return null;
        }

        const bankInfoRef = db.collection(bankId).doc('admin').collection('bank-info').doc('details');
        const bankInfo = await bankInfoRef.get();
        const bankData = bankInfo.exists ? bankInfo.data() : {};

        const moduleData = bankData.module || {};

        // Generate signed URL for profile image (matching mpanel-web logic)
        let profileImageUrl = '';
        const profilePic = userData.profilePic || '';
        if (profilePic) {
            if (profilePic.startsWith('http')) {
                // Already a full URL
                profileImageUrl = profilePic;
            } else {
                // It's a storage path, generate a signed URL
                try {
                    const [url] = await getStorage().bucket().file(profilePic).getSignedUrl({ action: 'read', expires: Date.now() + 604800000 });
                    profileImageUrl = url;
                } catch (e) {
                    console.error('Failed to get profile image signed URL:', e.message);
                    profileImageUrl = '';
                }
            }
        }

        return {
            name: userData.name || '',
            referrer: '',
            membershipNumber: '',
            joinDate: userData.createdAt ? (typeof userData.createdAt === 'string' ? userData.createdAt : new Date(userData.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })) : (userData.date ? new Date(userData.date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : ''),
            phone: userData.phone ? `+91 ${userData.phone}` : '',
            email: userData.email || '',
            profileImageUrl: profileImageUrl,
            bankName: bankData.bankName || '',
            address: bankData.address || '',
            deposit: moduleData.deposit !== undefined ? (moduleData.deposit === true || moduleData.deposit === 'true') : false,
            groupLoan: moduleData.groupLoan !== undefined ? (moduleData.groupLoan === true || moduleData.groupLoan === 'true') : (moduleData.grouploan !== undefined ? (moduleData.grouploan === true || moduleData.grouploan === 'true') : false),
            loan: moduleData.loan !== undefined ? (moduleData.loan === true || moduleData.loan === 'true') : false,
        };
    }
}

module.exports = new AuthService();
