const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate, getISTISOString } = require('../../routes/helper/dateHelper');

class MemberService {
    /**
     * Fetches all member KYC records for a given bank.
     */
    async viewMembers(bankId) {
        const members = [];
        const snapshot = await db
            .collection(bankId)
            .doc('kyc')
            .collection('member-kyc')
            .get();

        snapshot.forEach(doc => {
            const data = doc.data();
            members.push({
                id: doc.id,
                name: data.name || '',
                guardian: data.guardian || '',
                joiningDate: data.date || '',
                address: data.address || '',
                phone: data.phone || '',
                aadhar: data.aadhar || '',
                pan: data.pan || '',
                locationInfo: data.locationInfo || {},
                ...data,
            });
        });

        return members;
    }

    async viewMembersList(bankId, employeeUid) {
        const members = [];
        const snapshot = await db
            .collection(bankId)
            .doc('kyc')
            .collection('member-kyc')
            .where('associatedEmployee', '==', employeeUid)
            .get();

        snapshot.forEach(doc => {
            const data = doc.data();
            members.push({
                id: doc.id,
                name: data.name || '',
                guardian: data.guardian || '',
                phone: data.phone || '',
                active: data.active !== undefined ? data.active : true,
            });
        });

        return members;
    }

    /**
     * Fetches full details of a single member by memberId.
     */
    async getMemberDetails(bankId, memberId) {
        const docRef = db
            .collection(bankId)
            .doc('kyc')
            .collection('member-kyc')
            .doc(memberId);

        const docSnap = await docRef.get();

        if (!docSnap.exists) {
            return null;
        }

        return {
            id: docSnap.id,
            ...docSnap.data(),
        };
    }

    /**
     * Checks if Aadhar already exists in the system.
     */
    async isAadharDuplicate(bankId, aadhar) {
        const aadharSnap = await db.collection(bankId).doc('kyc').collection('member-kyc').where('aadhar', '==', aadhar).get();
        return !aadharSnap.empty;
    }

    /**
     * Checks if PAN already exists in the system.
     */
    async isPanDuplicate(bankId, pan) {
        const panSnap = await db.collection(bankId).doc('kyc').collection('member-kyc').where('pan', '==', pan).get();
        return !panSnap.empty;
    }

    /**
     * Checks if Phone Number already exists in the system.
     */
    async isPhoneDuplicate(bankId, phone) {
        const phoneSnap = await db.collection(bankId).doc('kyc').collection('member-kyc').where('phone', '==', phone).get();
        return !phoneSnap.empty;
    }

    /**
     * Executes atomic transaction to generate unique kycId and save the member.
     */
    async addNewMember(bankId, filteredBody, req) {
        let generatedKycId = '';

        await db.runTransaction(async (t) => {
            const iteratorRef = db.collection(bankId).doc('admin').collection('iterator').doc('kyc');
            const iteratorSnap = await t.get(iteratorRef);
            
            const prefix = iteratorSnap.data().prefix || '';
            const value = iteratorSnap.data().value;
            const kycId = `${prefix}${value}`;
            generatedKycId = kycId;
  
            const kycRef = db.collection(bankId).doc('kyc').collection('member-kyc').doc(kycId);
            
            // Update iterator value
            const nextValue = (parseInt(value) + 1).toString();
            t.update(iteratorRef, {
                value: nextValue,
                isUsed: true
            });

            // Formulate member data
            const createdMemberData = {
                ...filteredBody,
                date: filteredBody.date || getSystemDate(),
                associatedEmployee: req.uid,
                selectedUserEmail: req.email,
                selectedUserId: req.uid,
                author: req.email,
                createdAt: getISTISOString(),
                active: true,
                id: kycId,
            };

            // Set document
            t.set(kycRef, createdMemberData);
        });

        return generatedKycId;
    }

    /**
     * Retrieves member KYC document reference.
     */
    async getMember(bankId, kycId) {
        return db.collection(bankId).doc('kyc').collection('member-kyc').doc(kycId);
    }
}

module.exports = new MemberService();
