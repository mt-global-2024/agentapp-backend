const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate, getISTISOString } = require('../../routes/helper/dateHelper');
const { formatIteratorId, getNextIteratorValue } = require('../../utils/iteratorHelper');

class MemberService {
    /**
     * Moves any uploaded temp KYC images from temp/{bankId}/member-image-assets/{uuid}/{field}
     * to member/image-assets/{finalId}/{field} and stores permanent URLs on memberData.
     */
    async processTempImages(bankId, finalId, tempIdentifier, memberData) {
        if (!tempIdentifier || typeof tempIdentifier !== 'string' || tempIdentifier === '#') {
            return;
        }
        try {
            let projectId = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || process.env.GCP_PROJECT_ID || admin.app().options.projectId;
            if (!projectId) {
                try {
                    const { GoogleAuth } = require('google-auth-library');
                    projectId = await new GoogleAuth().getProjectId();
                } catch (_) {}
            }
            projectId = projectId || 'mt-global-foundation';
            const bucket = admin.storage().bucket(`${projectId}.firebasestorage.app`);
            const tempPrefix = `temp/${bankId || 'global'}/member-image-assets/${tempIdentifier}/`;
            const [files] = await bucket.getFiles({ prefix: tempPrefix });
            if (!files || files.length === 0) return;

            for (const file of files) {
                const fieldName = file.name.slice(tempPrefix.length);
                if (!fieldName) continue;
                const permPath = `member/image-assets/${finalId}/${fieldName}`;
                await file.copy(bucket.file(permPath));
                const downloadToken = require('crypto').randomUUID();
                await bucket.file(permPath).setMetadata({
                    metadata: { firebaseStorageDownloadTokens: downloadToken },
                });
                const urlKey = fieldName === 'address-proof'
                    ? 'addressProof'
                    : fieldName === 'id-proof'
                        ? 'idProof'
                        : fieldName;
                memberData[urlKey] = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(permPath)}?alt=media&token=${downloadToken}`;
                file.delete().catch((e) => console.error('Temp deletion failed:', e));
            }
        } catch (err) {
            console.error('Failed to process temp KYC images:', err);
        }
    }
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
        const [snapshot, groupsSnap] = await Promise.all([
            db
                .collection(bankId)
                .doc('kyc')
                .collection('member-kyc')
                .where('associatedEmployee', '==', employeeUid)
                .get(),
            db
                .collection(bankId)
                .doc('kyc')
                .collection('group')
                .get(),
        ]);

        const groupNames = {};
        groupsSnap.forEach(gDoc => {
            const gData = gDoc.data();
            groupNames[gDoc.id] = gData.name || gDoc.id;
        });

        snapshot.forEach(doc => {
            const data = doc.data();
            const groupId = (data.group || '').toString().trim();
            members.push({
                id: doc.id,
                name: data.name || '',
                guardian: data.guardian || '',
                phone: data.phone || '',
                active: data.active !== undefined ? data.active : true,
                group: groupId,
                groupName: groupId ? (groupNames[groupId] || groupId) : '',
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
            
            const iteratorData = iteratorSnap.data();
            const kycId = formatIteratorId(iteratorData);
            generatedKycId = kycId;
  
            const kycRef = db.collection(bankId).doc('kyc').collection('member-kyc').doc(kycId);
            
            // Update iterator value
            const nextValue = getNextIteratorValue(iteratorData, (parseInt(iteratorData.value, 10) || 1) + 1);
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
                author: req.uid || req.email,
                createdAt: getISTISOString(),
                active: true,
                id: kycId,
            };

            await this.processTempImages(bankId, kycId, filteredBody.uuid, createdMemberData);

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

    /**
     * Fetches groups for a bank (filtered by agent unless admin/root).
     */
    async viewGroups(bankId, employeeUid) {
        const [groupsSnapshot, employeesSnapshot] = await Promise.all([
            db.collection(bankId).doc('kyc').collection('group').get(),
            db.collection(bankId).doc('admin').collection('users').get(),
        ]);

        const employees = {};
        employeesSnapshot.forEach((doc) => {
            employees[doc.id] = doc.data();
        });

        const currentUser = employees[employeeUid];
        const isAdmin = currentUser && (currentUser.role === 'admin' || currentUser.role === 'root');

        const groups = [];
        groupsSnapshot.forEach((doc) => {
            const data = doc.data();
            if (data.hide || doc.id === '100000') return;
            if (!isAdmin && data.associatedEmployee !== employeeUid) return;

            const joinedMembers = data.joinedMembers || {};
            const assoc = employees[data.associatedEmployee];
            groups.push({
                id: doc.id,
                name: data.name || '',
                associatedEmployee: data.associatedEmployee || '',
                agentName: assoc ? (assoc.name || '') : '',
                status: data.status || 'active',
                membersCount: Object.keys(joinedMembers).length,
            });
        });

        groups.sort((a, b) => b.id.localeCompare(a.id));
        return groups;
    }

    /**
     * Fetches full details of a single group by groupId.
     */
    async getGroupDetails(bankId, groupId) {
        const docSnap = await db
            .collection(bankId)
            .doc('kyc')
            .collection('group')
            .doc(groupId)
            .get();

        if (!docSnap.exists) {
            return null;
        }

        const data = docSnap.data();
        let agentName = '';
        if (data.associatedEmployee) {
            const empSnap = await db
                .collection(bankId)
                .doc('admin')
                .collection('users')
                .doc(data.associatedEmployee)
                .get();
            if (empSnap.exists) {
                agentName = empSnap.data().name || '';
            }
        }

        const joinedMembers = data.joinedMembers || {};
        const membersList = Object.values(joinedMembers).map((m) => ({
            kyc: (m.kyc || '').toString(),
            name: (m.name || '').toString(),
            guardian: (m.guardian || '').toString(),
            phone: (m.phone || '').toString(),
            address: (m.address || '').toString(),
            aadhar: (m.aadhar || '').toString(),
        }));

        return {
            id: docSnap.id,
            name: data.name || '',
            date: data.date || '',
            associatedEmployee: data.associatedEmployee || '',
            agentName,
            status: data.status || 'active',
            createdAt: data.createdAt || '',
            membersCount: membersList.length,
            members: membersList,
        };
    }

    /**
     * Creates a new group atomically using the group iterator and updates member KYC docs.
     */
    async createGroup(bankId, groupData, creatorUid) {
        return await db.runTransaction(async (t) => {
            const rawMembers = Array.isArray(groupData.members)
                ? groupData.members
                : Object.values(groupData.joinedMembers || {});

            if (rawMembers.length < 2) {
                throw new Error('At least 2 members are required to create a group.');
            }

            const uniqueIds = new Set(
                rawMembers.map((m) => (m.kyc || m.id || '').toString().trim().toUpperCase()).filter(Boolean)
            );
            if (uniqueIds.size !== rawMembers.length) {
                throw new Error('Duplicate members detected. Each member can only be added once.');
            }

            const groupIteratorRef = db.collection(bankId).doc('admin').collection('iterator').doc('group');
            const getGroupIterator = await t.get(groupIteratorRef);
            if (!getGroupIterator.exists) {
                throw new Error('Group iterator not initialized. Please contact support.');
            }

            const iteratorData = getGroupIterator.data();
            const groupNumber = formatIteratorId(iteratorData);
            const newIteratorValue = getNextIteratorValue(iteratorData, (Number.parseInt(iteratorData.value, 10) || 1) + 1);

            const joinedMembers = {};
            const memberKycDocs = [];

            for (let i = 0; i < rawMembers.length; i++) {
                const kycId = (rawMembers[i].kyc || rawMembers[i].id || '').toString().trim();
                if (!kycId) {
                    throw new Error(`Member at position ${i + 1} is missing KYC ID.`);
                }

                const cifRef = db.collection(bankId).doc('kyc').collection('member-kyc').doc(kycId);
                const cifDoc = await t.get(cifRef);
                if (!cifDoc.exists) {
                    throw new Error(`Invalid member ID: ${kycId}`);
                }

                const kycData = cifDoc.data();
                const existingGroupId = (kycData.group || '').toString().trim();
                if (existingGroupId) {
                    const existingGroupRef = db.collection(bankId).doc('kyc').collection('group').doc(existingGroupId);
                    const existingGroupDoc = await t.get(existingGroupRef);
                    const existingGroupName = existingGroupDoc.exists
                        ? (existingGroupDoc.data().name || existingGroupId)
                        : existingGroupId;
                    throw new Error(`Member ${kycData.name || kycId} already exists in ${existingGroupName} group.`);
                }

                joinedMembers[i.toString()] = {
                    kyc: kycId,
                    name: kycData.name || rawMembers[i].name || '',
                    guardian: kycData.guardian || '',
                    address: kycData.address || '',
                    phone: kycData.phone || kycData.mobile || 'N/A',
                    aadhar: kycData.aadhar || '',
                };
                memberKycDocs.push(cifRef);
            }

            t.update(groupIteratorRef, {
                value: newIteratorValue,
                isUsed: true,
            });

            memberKycDocs.forEach((ref) => {
                t.update(ref, { group: groupNumber });
            });

            const groupRef = db.collection(bankId).doc('kyc').collection('group').doc(groupNumber);
            t.set(groupRef, {
                name: (groupData.name || '').trim(),
                date: groupData.date || getSystemDate(),
                groupHead: groupData.groupHead || '',
                joinedMembers,
                associatedEmployee: creatorUid,
                status: 'active',
                createdAt: getISTISOString(),
            });

            return groupNumber;
        });
    }

    /**
     * Adds one or more members to an existing group atomically.
     */
    async addGroupMembers(bankId, groupId, memberIds, modifierUid) {
        return await db.runTransaction(async (t) => {
            const uniqueIds = [...new Set(memberIds.map((id) => id.toString().trim()).filter(Boolean))];
            if (uniqueIds.length === 0) {
                throw new Error('At least one member is required.');
            }

            const groupRef = db.collection(bankId).doc('kyc').collection('group').doc(groupId);
            const memberRefs = uniqueIds.map((id) =>
                db.collection(bankId).doc('kyc').collection('member-kyc').doc(id)
            );

            const [groupDoc, ...cifDocs] = await Promise.all([
                t.get(groupRef),
                ...memberRefs.map((ref) => t.get(ref)),
            ]);

            if (!groupDoc.exists) {
                throw new Error('Group not found.');
            }

            const groupData = groupDoc.data();
            const currentMembers = Object.values(groupData.joinedMembers || {});
            const existingInGroupSet = new Set(
                currentMembers.map((m) => (m.kyc || '').toString().trim())
            );

            for (let i = 0; i < uniqueIds.length; i++) {
                const memberId = uniqueIds[i];
                const cifDoc = cifDocs[i];
                if (!cifDoc.exists) {
                    throw new Error(`Invalid member ID: ${memberId}`);
                }

                const kycData = cifDoc.data();
                const existingGroupId = (kycData.group || '').toString().trim();
                if (existingGroupId) {
                    if (existingGroupId === groupId) {
                        throw new Error(`Member ${kycData.name || memberId} is already in this group.`);
                    }
                    const otherGroupRef = db.collection(bankId).doc('kyc').collection('group').doc(existingGroupId);
                    const otherGroupDoc = await t.get(otherGroupRef);
                    const otherGroupName = otherGroupDoc.exists
                        ? (otherGroupDoc.data().name || existingGroupId)
                        : existingGroupId;
                    throw new Error(`Member ${kycData.name || memberId} already exists in ${otherGroupName} group.`);
                }

                if (existingInGroupSet.has(memberId)) {
                    throw new Error(`Member ${kycData.name || memberId} is already in this group.`);
                }

                currentMembers.push({
                    kyc: memberId,
                    name: kycData.name || '',
                    guardian: kycData.guardian || '',
                    address: kycData.address || '',
                    phone: kycData.phone || kycData.mobile || 'N/A',
                    aadhar: kycData.aadhar || '',
                });
                existingInGroupSet.add(memberId);
            }

            const updatedJoinedMembers = {};
            currentMembers.forEach((m, idx) => {
                updatedJoinedMembers[idx.toString()] = m;
            });

            t.update(groupRef, {
                joinedMembers: updatedJoinedMembers,
                updatedAt: getISTISOString(),
                updatedBy: modifierUid || '',
            });
            memberRefs.forEach((ref) => {
                t.update(ref, { group: groupId });
            });
        });
    }

    /**
     * Removes a single member from an existing group atomically.
     */
    async removeGroupMember(bankId, groupId, memberId, modifierUid) {
        return await db.runTransaction(async (t) => {
            const groupRef = db.collection(bankId).doc('kyc').collection('group').doc(groupId);
            const cifRef = db.collection(bankId).doc('kyc').collection('member-kyc').doc(memberId);

            const [groupDoc, cifDoc] = await Promise.all([t.get(groupRef), t.get(cifRef)]);

            if (!groupDoc.exists) {
                throw new Error('Group not found.');
            }

            const groupData = groupDoc.data();
            const currentMembers = Object.values(groupData.joinedMembers || {});
            const remaining = currentMembers.filter(
                (m) => (m.kyc || '').toString().trim() !== memberId
            );

            if (remaining.length === currentMembers.length) {
                throw new Error('Member not found in this group.');
            }

            if (remaining.length < 1) {
                throw new Error('Group must have at least 1 member.');
            }

            const updatedJoinedMembers = {};
            remaining.forEach((m, idx) => {
                updatedJoinedMembers[idx.toString()] = m;
            });

            t.update(groupRef, {
                joinedMembers: updatedJoinedMembers,
                updatedAt: getISTISOString(),
                updatedBy: modifierUid || '',
            });

            if (cifDoc.exists) {
                t.update(cifRef, { group: '' });
            }
        });
    }

    async getDynamicFields(bankId) {
        const defaults = ['Aadhar', 'PAN', 'Voter ID', 'Ration Card'];
        const branchSnap = await db.collection(bankId).doc('admin').collection('fieldlebel').doc('options').get();
        if (branchSnap.exists && branchSnap.data() && Array.isArray(branchSnap.data().identityDocuments)) {
            return branchSnap.data();
        }
        const bankDoc = await db.collection('admin').doc('organization').collection('banks').doc(bankId).get();
        const mainBranchId = bankDoc.exists ? bankDoc.data()?.mainBranchId : null;
        if (mainBranchId && mainBranchId !== bankId) {
            const mainSnap = await db.collection(mainBranchId).doc('admin').collection('fieldlebel').doc('options').get();
            if (mainSnap.exists && mainSnap.data() && Array.isArray(mainSnap.data().identityDocuments)) {
                return mainSnap.data();
            }
        }
        return { identityDocuments: defaults };
    }
}

module.exports = new MemberService();
