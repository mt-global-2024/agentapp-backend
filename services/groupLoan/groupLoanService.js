const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate, getISTISOString, getISTTransactionPrefix } = require('../../routes/helper/dateHelper');

class GroupLoanService {
    async getActiveGroupLoans(bankId, employeeId) {
        const accountsRef = db.collection(bankId).doc('accounts').collection('group-loan');
        let query = accountsRef;
        if (employeeId) {
            query = query.where('associatedEmployee', '==', employeeId);
        }
        const accountsSnapshot = await query.get();

        const filteredDocs = accountsSnapshot.docs
            .filter(doc => {
                const data = doc.data();
                const hasValidApplicant = data.memberData && Array.isArray(data.memberData) && data.memberData.length > 0;
                const isNotPendingOrRejected = !['pending', 'approve', 'reject'].includes(data.status);
                return data.closed !== true && hasValidApplicant && isNotPendingOrRejected;
            });

        const results = await Promise.all(filteredDocs.map(async doc => {
            const data = doc.data();
            const accountId = doc.id;

            let name = data.groupName || 'Group Loan';
            let phone = 'N/A';
            let address = 'N/A';
            let uuid = data.groupId || '';
            
            try {
                if (data.memberData && data.memberData.length > 0) {
                    const contactMember = data.memberData.find(m => m.isGroupHead) || data.memberData[0];
                    phone = contactMember.phone || contactMember.mobile || 'N/A';
                    address = contactMember.address || 'N/A';
                    if (phone === 'N/A' && (contactMember.id || contactMember.memberId)) {
                        const mid = contactMember.id || contactMember.memberId;
                        const kycDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(mid.toString()).get();
                        if (kycDoc.exists) {
                            const kycData = kycDoc.data();
                            phone = kycData.phone || kycData.mobile || kycData.whatsAppNumber || 'N/A';
                            address = kycData.address || 'N/A';
                        }
                    }
                }
            } catch (err) {
                console.error(`Error fetching KYC for group ${accountId}:`, err);
            }

            let exactPaidAmount = 0;
            try {
                const txSnapshot = await db.collection(bankId).doc('accounts').collection('group-loan').doc(accountId).collection('transaction').get();
                txSnapshot.forEach(txDoc => {
                    const txData = txDoc.data();
                    if (txData && txData.type && txData.type.toLowerCase() === 'credit') {
                        exactPaidAmount += Number(txData.amount) || 0;
                    }
                });
            } catch (err) {
                console.error(`Error fetching transactions for account ${accountId}:`, err);
            }

            const planDetails = data.planDetails || {};
            const cleanPlanDetails = {
                type: planDetails.type || '',
                name: planDetails.name || '',
                interestRate: planDetails.interestRate || 0,
                emiMode: planDetails.emiMode || '',
                emiCount: planDetails.emiCount || 0,
                emiInterval: planDetails.emiInterval || '',
            };

            const emiSchedule = data.emiSchedule || [];
            const nextEmi = emiSchedule.find(e => e.status !== 'paid');
            const nextEmiDate = nextEmi ? nextEmi.dueDate : 'N/A';

            const currentPaidTotal = Number(data.currentPaidTotal) || exactPaidAmount || 0;
            const totalEMICount = Number(data.totalEMI || data.emiCount || data.planDetails?.emiCount || 0);
            const emiAmount = Number(data.emiAmount || 0);
            const remainingBalance = Math.max(0, parseFloat(((totalEMICount * emiAmount) - currentPaidTotal).toFixed(2)));

            const todayStr = new Date().toISOString().split('T')[0];
            const arrear = emiSchedule
                .filter(e => e.dueDate < todayStr)
                .reduce((sum, e) => sum + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0);

            const todayEMI = emiSchedule.find(e => e.dueDate === todayStr && e.status !== 'paid');
            const todayDemand = todayEMI ? (parseFloat(todayEMI.amount || 0) - parseFloat(todayEMI.paidAmount || 0)) : 0;
            const currentDemand = parseFloat((todayDemand + arrear).toFixed(2));

            let computedStatus = 'ACTIVE';
            if (data.closed === true) {
                computedStatus = 'PAID';
            } else if (arrear > 0) {
                computedStatus = 'OVERDUE';
            } else {
                const hasDueToday = emiSchedule.some(e => e.dueDate === todayStr && e.status !== 'paid');
                if (hasDueToday) {
                    computedStatus = 'DUE';
                } else if (emiSchedule.length > 0 && emiSchedule.every(e => e.status === 'paid')) {
                    computedStatus = 'PAID';
                }
            }

            return {
                id: accountId,
                account: data.account || accountId,
                loanAmount: Number(data.disbursement) || Number(data.loanAmount) || Number(data.amount) || 0,
                disbursement: Number(data.disbursement) || 0,
                loanDate: data.loanDate || '',
                disbursementDate: data.disbursementDate || data.loanDate || '',
                totalEMI: Number(data.totalEMI || data.emiCount || 0),
                paidEMI: Number(data.paidEMI || 0),
                emiAmount: Number(data.emiAmount || 0),
                applicants: data.memberData || [],
                name: name,
                phone: phone,
                address: address,
                uuid: uuid,
                exactPaidAmount: exactPaidAmount,
                planDetails: cleanPlanDetails,
                remainingBalance: remainingBalance,
                nextEmiDate: nextEmiDate,
                status: computedStatus,
                currentDemand: currentDemand,
                arrear: arrear
            };
        }));

        return results;
    }

    async getAccountsDetails(bankId, accountNumber) {
        const transactions = [];
        const accountRef = db.collection(bankId).doc('accounts').collection('group-loan').doc(accountNumber);
        const accountSnapshot = await accountRef.get();
        
        if (!accountSnapshot.exists) {
            return null;
        }

        const accountData = accountSnapshot.data();
        let name = accountData.groupName || 'Group Loan';
        let fatherName = 'N/A';
        let dob = 'N/A';
        let email = 'N/A';
        let phone = 'N/A';
        let address = 'N/A';
        let locationInfo = {};
        let uuid = accountData.groupId || '';

        if (accountData.memberData && accountData.memberData.length > 0) {
            const contactMember = accountData.memberData.find(m => m.isGroupHead) || accountData.memberData[0];
            const mid = contactMember.id || contactMember.memberId;
            if (mid) {
                const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(mid.toString()).get();
                if (kycInfo.exists) {
                    name = accountData.groupName || kycInfo.data().name || 'Group Loan';
                    fatherName = kycInfo.data().guardian || 'N/A';
                    dob = String(kycInfo.data().dob || 'N/A');
                    email = kycInfo.data().email || 'N/A';
                    phone = `${kycInfo.data().phone || kycInfo.data().mobile || 'N/A'}`;
                    address = kycInfo.data().address || 'N/A';
                    locationInfo = kycInfo.data().locationInfo || {};
                }
            }
        }
        
        const emiSchedule = accountData.emiSchedule || [];
        const todayStr = new Date().toISOString().split('T')[0];
        const arrear = emiSchedule
            .filter(e => e.dueDate < todayStr)
            .reduce((s, e) => s + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0);

        let computedStatus = 'ACTIVE';
        if (accountData.closed === true) {
            computedStatus = 'PAID';
        } else if (arrear > 0) {
            computedStatus = 'OVERDUE';
        } else {
            const hasDueToday = emiSchedule.some(e => e.dueDate === todayStr && e.status !== 'paid');
            if (hasDueToday) {
                computedStatus = 'DUE';
            } else if (emiSchedule.length > 0 && emiSchedule.every(e => e.status === 'paid')) {
                computedStatus = 'PAID';
            }
        }

        const nextEmi = emiSchedule.find(e => e.status !== 'paid');
        const nextEmiDate = nextEmi ? nextEmi.dueDate : 'N/A';
        const planDetails = accountData.planDetails || {};

        const totalLoanAmount = Number(accountData.loanAmount) || Number(accountData.amount) || 0;
        const currentPaidTotal = Number(accountData.currentPaidTotal) || 0;
        const totalEMICount = Number(accountData.totalEMI || accountData.emiCount || planDetails.emiCount || 0);
        const emiAmount = Number(accountData.emiAmount || 0);
        const remainingBalance = Math.max(0, (totalEMICount * emiAmount) - currentPaidTotal);

        const todayEMI = emiSchedule.find(e => e.dueDate === todayStr && e.status !== 'paid');
        const todayDemand = todayEMI ? (parseFloat(todayEMI.amount || 0) - parseFloat(todayEMI.paidAmount || 0)) : 0;
        const currentDemand = parseFloat((todayDemand + arrear).toFixed(2));

        return {
            accountNumber: String(accountSnapshot.id),
            accountType: String(accountData.accountType || 'group-loan' || ""),
            applicants: Array.isArray(accountData.memberData) ? accountData.memberData.map(m => m.name || m.memberId || m.id).join(', ') : "",
            loanAmount: totalLoanAmount,
            disbursementAmount: Number(accountData.disbursementAmount || accountData.disbursement || totalLoanAmount),
            disbursementDate: String(accountData.disbursementDate || accountData.loanDate || ""),
            groupName: name,
            status: accountData.status || 'Active',
            openingDate: accountData.date || accountData.timestamp || '',
            uuid: uuid,
            schemeName: accountData.planName || 'Group Loan',
            interestRate: accountData.interestRate || '0',
            emiAmount: accountData.emiAmount || '0',
            currentPaidTotal: currentPaidTotal,
            remainingBalance: remainingBalance,
            currentDemand: currentDemand,
            arrear: arrear
        };
    }

    async createTransaction(bankId, reqBody) {
        const { accountNumber, amount, description, uid, gpsLocation } = reqBody;
        const date = getSystemDate();

        return await db.runTransaction(async (t) => {
            const accountRef = db.collection(bankId).doc('accounts').collection('group-loan').doc(accountNumber);
            const accountSnapshot = await t.get(accountRef);
            if (!accountSnapshot.exists) throw new Error("Account not found");

            let transactionId;
            const iteratorRef = db.collection(bankId).doc('admin').collection('transIterator').doc(date);
            const iteratorSnapshot = await t.get(iteratorRef);

            if (iteratorSnapshot.exists) {
                transactionId = iteratorSnapshot.data().value + 1;
            } else {
                transactionId = getISTTransactionPrefix() + 1;
            }

            t.set(iteratorRef, { value: transactionId });

            let groupName = accountSnapshot.data().groupName || 'Group Loan';

            const transRef = db.collection(bankId).doc('app-transaction').collection('group-loan').doc(transactionId.toString());
            
            t.set(transRef, {
                transactionId: transactionId.toString(),
                accountNumber: String(accountSnapshot.id),
                accountType: 'group-loan',
                name: groupName,
                phone: "",
                amount: Number(amount),
                description: description,
                method: 'cash',
                date: date,
                createdAt: getISTISOString(),
                type: 'credit',
                createdBy: uid,
                gpsLocation: gpsLocation || null,
            });

            return transactionId.toString();
        });
    }
}

module.exports = new GroupLoanService();
