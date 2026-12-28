const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate, getISTISOString, getISTTransactionPrefix } = require('../../routes/helper/dateHelper');
const loanCalculateService = require('./loanCalculateService');
const { formatIteratorId, getNextIteratorValue } = require('../../utils/iteratorHelper');

class LoanService {
    async getAccountTypes(bankId) {
        const accountTypesSnap = await db.collection(bankId).doc('accounts').listCollections();
        const accountTypes = accountTypesSnap.map(coll => coll.id);
        return accountTypes.filter(type => (type === 'loan' || type === 'group-loan'));
    }

    async getAllAccounts(bankId, employeeId, statusFilter = 'active') {
        let isAdmin = false;
        if (employeeId) {
            const empSnap = await db.collection(bankId).doc('admin').collection('users').doc(employeeId).get();
            if (empSnap.exists) {
                const role = empSnap.data().role;
                isAdmin = role === 'admin' || role === 'root';
            }
        }

        let query = db.collection(bankId).doc('accounts').collection('loan');
        if (employeeId && !isAdmin) {
            query = query.where('associatedEmployee', '==', employeeId);
        }

        const accountSnapshot = await query.get();
        const todayStr = new Date().toISOString().split('T')[0];
        const normalizedFilter = ['pending', 'closed'].includes(statusFilter) ? statusFilter : 'active';
        const memberIds = new Set();
        const rawAccounts = [];

        accountSnapshot.forEach(doc => {
            const data = doc.data();
            if (data.status === 'reject') return;

            const isClosed = data.closed === true || data.status === 'closed';
            const isPending = !isClosed && ['pending', 'approve'].includes(data.status);
            const isActive = !isClosed && !isPending;

            if (normalizedFilter === 'pending' && !isPending) return;
            if (normalizedFilter === 'active' && !isActive) return;
            if (normalizedFilter === 'closed' && !isClosed) return;

            const applicantId = Array.isArray(data.applicants) && data.applicants.length > 0
                ? String(data.applicants[0])
                : '';
            if (applicantId) memberIds.add(applicantId);

            const planDetails = data.planDetails || {};
            const emiSchedule = Array.isArray(data.emiSchedule) ? data.emiSchedule : [];
            const totalEMI = Number(data.totalEMI || data.emiCount || planDetails.emiCount || 0);
            const paidEMI = Number(data.paidEMI || 0);
            const emiAmount = Number(data.emiAmount || 0);
            const currentPaidTotal = Number(data.currentPaidTotal || 0);
            const remainingBalance = (isClosed || isPending)
                ? 0
                : Math.max(0, parseFloat(((totalEMI * emiAmount) - currentPaidTotal).toFixed(2)));

            const arrear = (isClosed || isPending)
                ? 0
                : parseFloat(
                    emiSchedule
                        .filter(e => e.dueDate < todayStr && e.status !== 'paid')
                        .reduce((sum, e) => sum + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0)
                        .toFixed(2)
                );

            let computedStatus = 'ACTIVE';
            if (isClosed) {
                computedStatus = 'CLOSED';
            } else if (isPending) {
                computedStatus = data.status === 'approve' ? 'APPROVED' : 'PENDING';
            } else if (arrear > 0) {
                computedStatus = 'OVERDUE';
            } else if (emiSchedule.some(e => e.dueDate === todayStr && e.status !== 'paid')) {
                computedStatus = 'DUE';
            }

            rawAccounts.push({
                accountNumber: String(doc.id),
                accountType: 'loan',
                memberId: applicantId,
                applicants: Array.isArray(data.applicants) ? data.applicants.join(', ') : '',
                loanAmount: Number(data.disbursement) || Number(data.loanAmount) || Number(data.amount) || 0,
                emiAmount,
                openingDate: String(data.disbursementDate || data.loanDate || ''),
                disbursementDate: String(data.disbursementDate || data.loanDate || ''),
                closedDate: String(data.closedDate || ''),
                totalEMI,
                paidEMI,
                planName: String(planDetails.name || data.scheme || ''),
                loanType: String(planDetails.type || data.loanType || 'Personal Loan'),
                emiMode: String(planDetails.emiMode || ''),
                remainingBalance,
                arrear,
                status: computedStatus,
                name: data.applicantName || data.name || '',
                phone: '',
                address: '',
            });
        });

        // Batch-fetch member KYC records in parallel instead of sequential N+1 reads
        const memberMap = {};
        await Promise.all(
            Array.from(memberIds).map(async (mid) => {
                const kycDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(mid).get();
                if (kycDoc.exists) {
                    memberMap[mid] = kycDoc.data();
                }
            })
        );

        const accounts = rawAccounts.map(acc => {
            const kyc = memberMap[acc.memberId];
            if (kyc) {
                acc.name = kyc.name || acc.name;
                acc.phone = String(kyc.phone || kyc.mobile || '');
                acc.address = String(kyc.address || '');
                acc.uuid = kyc.uuid || '';
            }
            return acc;
        });

        accounts.sort((a, b) => b.accountNumber.localeCompare(a.accountNumber));
        return accounts;
    }

    async getAccountsDetails(bankId, accountNumber) {
        const transactions = [];
        const accountRef = db.collection(bankId).doc('accounts').collection('loan').doc(accountNumber);
        const accountSnapshot = await accountRef.get();
        
        if (!accountSnapshot.exists) {
            return null;
        }

        const accountTransactions = await db.collection(bankId).doc('accounts').collection('loan').doc(accountNumber).collection('transaction').get();
        let exactPaidAmount = 0;
        accountTransactions.forEach(doc => {
            const txData = doc.data();
            const txAmount = Number(txData.amount || 0);
            if (txData.type === 'credit') {
                exactPaidAmount += txAmount;
            }
            const rawCreatedAt = txData.createdAt || txData.timestamp || '';
            const createdAtStr = rawCreatedAt && typeof rawCreatedAt.toDate === 'function'
                ? rawCreatedAt.toDate().toISOString()
                : String(rawCreatedAt || '');
            transactions.push({
                date: String(txData.transactionDate || txData.entryDate || txData.date || createdAtStr || ''),
                createdAt: createdAtStr,
                amount: txAmount,
                emiCount: Number(txData.paidEMI) || 0,
                description: String(txData.narration),
                type: String(txData.type),
                method: String(txData.method),
                status: String(txData.status || 'authorized'),
                transactionId: String(doc.id),
            });
        });

        const accountData = accountSnapshot.data();
        const planDetails = accountData.planDetails || {};
        const emiSchedule = Array.isArray(accountData.emiSchedule) ? accountData.emiSchedule : [];
        const todayStr = new Date().toISOString().split('T')[0];

        const currentPaidTotal = Number(accountData.currentPaidTotal) || exactPaidAmount || 0;
        const paidPrincipal = parseFloat(Number(accountData.currentPaidPrincipal || accountData.totalPaidPrincipal || 0).toFixed(2));
        const paidInterest = parseFloat(Number(accountData.currentPaidInterest || accountData.totalPaidInterest || 0).toFixed(2));
        const totalEMICount = Number(accountData.totalEMI || accountData.emiCount || planDetails.emiCount || 0);
        const paidEMI = Number(accountData.paidEMI || 0);
        const emiAmount = Number(accountData.emiAmount || 0);
        const loanAmount = Number(accountData.loanAmount) || Number(accountData.applyAmount) || Number(accountData.amount) || Number(accountData.disbursement) || 0;
        const totalPayable = parseFloat((totalEMICount * emiAmount).toFixed(2));
        const remainingPrincipal = Math.max(0, parseFloat((loanAmount - paidPrincipal).toFixed(2)));
        const remainingBalance = Math.max(0, parseFloat((totalPayable - currentPaidTotal).toFixed(2)));

        const arrear = parseFloat(
            emiSchedule
                .filter(e => e.dueDate < todayStr && e.status !== 'paid')
                .reduce((sum, e) => sum + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0)
                .toFixed(2)
        );
        const todayEMI = emiSchedule.find(e => e.dueDate === todayStr && e.status !== 'paid');
        const todayDemand = todayEMI ? (parseFloat(todayEMI.amount || 0) - parseFloat(todayEMI.paidAmount || 0)) : 0;
        const currentDemand = parseFloat((todayDemand + arrear).toFixed(2));
        const nextEmi = emiSchedule.find(e => e.status !== 'paid');
        const nextEmiDate = nextEmi ? nextEmi.dueDate : '-';

        let overdueDays = 0;
        const oldestUnpaid = emiSchedule.find(e => (e.status === 'unpaid' || e.status === 'partial') && e.dueDate < todayStr);
        if (oldestUnpaid) {
            const diff = new Date(todayStr) - new Date(oldestUnpaid.dueDate);
            overdueDays = Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
        }

        const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accountData.applicants[0]).get();
        
        const emiModeStr = String(accountData.emiCollection || planDetails.emiMode || accountData.emiMode || '-');

        return {
            accountNumber: String(accountSnapshot.id),
            accountType: String(accountData.accountType || 'loan'),
            applicants: Array.isArray(accountData.applicants) ? accountData.applicants.join(', ') : "",
            schemeName: accountData.planName || accountData.scheme || planDetails.name || 'Personal Loan',
            loanType: planDetails.type || accountData.loanType || '-',
            balance: Number(accountData.balance || 0),
            loanAmount: loanAmount,
            disbursement: Number(accountData.disbursement) || 0,
            disbursementAmount: Number(accountData.disbursementAmount || accountData.disbursement || loanAmount),
            disbursementDate: String(accountData.disbursementDate || accountData.loanDate || ""),
            openingDate: String(accountData.openingDate || accountData.loanDate || accountData.date || ""),
            interestRate: Number(accountData.interestRate ?? planDetails.interestRate ?? planDetails.interest ?? 0),
            totalEMI: totalEMICount,
            paidEMI: paidEMI,
            installment: `₹ ${emiAmount.toFixed(2)} (${emiModeStr.toLowerCase()})`,
            emisPaid: `${paidEMI} / ${totalEMICount}`,
            totalPayable: totalPayable,
            totalPaid: currentPaidTotal,
            paidPrincipalInterest: `₹ ${paidPrincipal.toFixed(2)} / ₹ ${paidInterest.toFixed(2)}`,
            remainingPrincipal: remainingPrincipal,
            remainingBalance: remainingBalance,
            currentDemand: currentDemand,
            arrear: arrear,
            overdueDays: overdueDays,
            nextEmiDate: nextEmiDate,
            name: kycInfo.data().name,
            fatherName: kycInfo.data().guardian,
            dob: String(kycInfo.data().dob),
            email: kycInfo.data().email,
            phone: `${kycInfo.data().phone}`,
            address: kycInfo.data().address,
            locationInfo: kycInfo.data().locationInfo || {},
            uuid: kycInfo.data().uuid,
            transactions: transactions,
            exactPaidAmount: exactPaidAmount,
            currentPaidTotal: currentPaidTotal,
        };
    }

    async getActiveLoans(bankId, employeeId) {
        const accountsRef = db.collection(bankId).doc('accounts').collection('loan');
        let query = accountsRef;
        if (employeeId) {
            query = query.where('associatedEmployee', '==', employeeId);
        }
        const accountsSnapshot = await query.get();

        const filteredDocs = accountsSnapshot.docs
            .filter(doc => {
                const data = doc.data();
                const hasValidApplicant = data.applicants && Array.isArray(data.applicants) && data.applicants.length > 0 && typeof data.applicants[0] === 'string' && data.applicants[0].trim() !== '';
                const isNotPendingOrRejected = !['pending', 'approve', 'reject'].includes(data.status);
                return data.closed !== true && hasValidApplicant && isNotPendingOrRejected;
            });

        const results = await Promise.all(filteredDocs.map(async doc => {
            const data = doc.data();
            const accountId = doc.id;
            const applicantId = data.applicants[0];

            let name = '';
            let phone = '';
            let address = '';
            let uuid = '';
            try {
                const kycDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(applicantId).get();
                if (kycDoc.exists) {
                    const kycData = kycDoc.data();
                    name = kycData.name || '';
                    phone = `${kycData.phone || ''}`;
                    address = kycData.address || '';
                    uuid = kycData.uuid || '';
                }
            } catch (err) {
                console.error(`Error fetching KYC for applicant ${applicantId}:`, err);
            }

            let exactPaidAmount = 0;
            try {
                const txSnapshot = await db.collection(bankId).doc('accounts').collection('loan').doc(accountId).collection('transaction').get();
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
            const nextEmiDate = nextEmi ? nextEmi.dueDate : '-';

            const currentPaidTotal = Number(data.currentPaidTotal) || exactPaidAmount || 0;
            const totalEMICount = Number(data.totalEMI || data.emiCount || data.planDetails?.emiCount || 0);
            const emiAmount = Number(data.emiAmount || 0);
            const remainingBalance = Math.max(0, parseFloat(((totalEMICount * emiAmount) - currentPaidTotal).toFixed(2)));

            const todayStr = new Date().toISOString().split('T')[0];
            const arrear = emiSchedule
                .filter(e => e.dueDate < todayStr)
                .reduce((sum, e) => sum + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0);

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
                loanAmount: Number(data.loanAmount) || Number(data.applyAmount) || Number(data.amount) || Number(data.disbursement) || 0,
                disbursement: Number(data.disbursement) || 0,
                disbursementAmount: Number(data.disbursement) || 0,
                loanDate: data.loanDate || '',
                disbursementDate: data.disbursementDate || data.loanDate || '',
                totalEMI: Number(data.totalEMI || data.emiCount || 0),
                paidEMI: Number(data.paidEMI || 0),
                emiAmount: Number(data.emiAmount || 0),
                applicants: data.applicants || [],
                name: name,
                phone: phone,
                address: address,
                uuid: uuid,
                exactPaidAmount: exactPaidAmount,
                planDetails: cleanPlanDetails,
                remainingBalance: remainingBalance,
                nextEmiDate: nextEmiDate,
                status: computedStatus,
            };
        }));

        return results;
    }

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
                const hasValidApplicant = data.applicants && Array.isArray(data.applicants) && data.applicants.length > 0 && typeof data.applicants[0] === 'string' && data.applicants[0].trim() !== '';
                const isNotPendingOrRejected = !['pending', 'approve', 'reject'].includes(data.status);
                return data.closed !== true && hasValidApplicant && isNotPendingOrRejected;
            });

        const results = await Promise.all(filteredDocs.map(async doc => {
            const data = doc.data();
            const accountId = doc.id;
            const applicantId = data.applicants[0];

            let name = '';
            let phone = '';
            let address = '';
            let uuid = '';
            try {
                const kycDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(applicantId).get();
                if (kycDoc.exists) {
                    const kycData = kycDoc.data();
                    name = kycData.name || '';
                    phone = `${kycData.phone || ''}`;
                    address = kycData.address || '';
                    uuid = kycData.uuid || '';
                }
            } catch (err) {
                console.error(`Error fetching KYC for applicant ${applicantId}:`, err);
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

            return {
                id: accountId,
                account: data.account || accountId,
                loanAmount: Number(data.loanAmount) || Number(data.applyAmount) || Number(data.amount) || Number(data.disbursement) || 0,
                disbursement: Number(data.disbursement) || 0,
                disbursementAmount: Number(data.disbursement) || 0,
                loanDate: data.loanDate || '',
                disbursementDate: data.disbursementDate || data.loanDate || '',
                totalEMI: Number(data.totalEMI || data.emiCount || 0),
                paidEMI: Number(data.paidEMI || 0),
                emiAmount: Number(data.emiAmount || 0),
                applicants: data.applicants || [],
                name: name,
                phone: phone,
                address: address,
                uuid: uuid,
                exactPaidAmount: exactPaidAmount,
                planDetails: cleanPlanDetails,
            };
        }));

        return results;
    }

    async getLoanApplicationStatus(bankId, accountNumber) {
        const accountRef = db.collection(bankId).doc('accounts').collection('loan').doc(accountNumber);
        const accountSnapshot = await accountRef.get();
        
        if (accountSnapshot.exists) {
            const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accountSnapshot.data().applicants[0]).get();
            return {
                found: true,
                message: "success",
                accountStatus: parseInt(accountSnapshot.data().disbursement) > 0 ? 'Approved & Loan Disbursed' : 'Approved & Disbursement Pending',
                accountNumber: String(accountSnapshot.id),
                accountType: String(accountSnapshot.data().accountType || 'loan' || ""),
                loanAmount: Number(accountSnapshot.data().loanAmount || 0),
                disbursement: Number(accountSnapshot.data().disbursement || 0),
                openingDate: String(accountSnapshot.data().loanDate || ""),
                name: kycInfo.data().name,
                phone: `${kycInfo.data().phone}`,
                address: kycInfo.data().address,
                uuid: kycInfo.data().uuid,
            };
        }

        const loanApplicationRef = db.collection(bankId).doc('approval-queue').collection('loan').doc(accountNumber);
        const loanApplicationSnapshot = await loanApplicationRef.get();
        
        if (loanApplicationSnapshot.exists) {
            return {
                found: true,
                message: "success",
                accountStatus: 'Pending',
                accountNumber: String(loanApplicationSnapshot.id),
                accountType: String(loanApplicationSnapshot.data().accountType || 'loan' || ""),
                loanAmount: Number(loanApplicationSnapshot.data().amount || 0),
                disbursement: Number(0),
                openingDate: String(loanApplicationSnapshot.data().loanDate || ""),
                name: loanApplicationSnapshot.data().memberData.name,
                phone: `${loanApplicationSnapshot.data().memberData.phone}`,
                address: loanApplicationSnapshot.data().memberData.address,
                uuid: loanApplicationSnapshot.data().memberData.uuid,
            };
        }

        return { found: false };
    }

    async getAccountForDropdown(bankId, searchKeyword, uid) {
        const applicableAccounts = [];
        const memberList = [];
        const memberIds = new Set();
        const accountsFromAccountSearch = new Set();
        const nextValue = searchKeyword.slice(0, -1) + String.fromCharCode(searchKeyword.slice(-1).charCodeAt(0) + 1);

        const allAccounts = await db.collection(bankId).doc('accounts').collection('loan').get();
        const matchingAccounts = [];
        
        allAccounts.forEach(doc => {
            const data = doc.data();
            const accountNumber = data.account || '';
            const isNotPendingOrRejected = !['pending', 'approve', 'reject'].includes(data.status);
            
            if (accountNumber.toLowerCase().startsWith(searchKeyword.toLowerCase())) {
                if (!data.closed && isNotPendingOrRejected) {
                    if (data.associatedEmployee === uid) {
                        matchingAccounts.push(doc);
                        accountsFromAccountSearch.add(accountNumber);
                    } else {
                        console.log(`🔎 [getAccountForDropdown] Loan Account ${accountNumber} belongs to ${data.associatedEmployee}, not ${uid}. Access denied.`);
                    }
                }
            }
        });

        for (const doc of matchingAccounts) {
            const data = doc.data();
            let memberData = {};

            if (Array.isArray(data.applicants) && data.applicants.length > 0) {
                const applicantId = data.applicants[0];
                const memberRef = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(applicantId).get();
                if (memberRef.exists) {
                    memberData = memberRef.data();
                    if (!memberIds.has(applicantId)) {
                        memberIds.add(applicantId);
                        memberList.push({
                            id: applicantId,
                            ...memberData,
                            searchType: 'account'
                        });
                    }
                }
            }

            // Calculate remaining balance and current demand (matches mpanel-web logic)
            const totalEMICount = Number(data.totalEMI || data.emiCount || 0);
            const emiAmt = parseFloat(data.emiAmount || 0);
            const currentPaidTotal = parseFloat(data.currentPaidTotal || 0);
            const remainingBalance = Math.max(0, parseFloat(((totalEMICount * emiAmt) - currentPaidTotal).toFixed(2)));

            const emiSchedule = data.emiSchedule || [];
            const todayStr = new Date().toISOString().split('T')[0];
            const arrear = emiSchedule
                .filter(e => e.dueDate < todayStr)
                .reduce((sum, e) => sum + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0);
            const todayEMI = emiSchedule.find(e => e.dueDate === todayStr && e.status !== 'paid');
            const todayDemand = todayEMI ? (parseFloat(todayEMI.amount || 0) - parseFloat(todayEMI.paidAmount || 0)) : 0;
            const currentDemand = parseFloat((todayDemand + arrear).toFixed(2));

            applicableAccounts.push({
                accountNumber: String(data.account || doc.id),
                accountType: 'loan',
                memberId: Array.isArray(data.applicants) && data.applicants.length > 0 ? String(data.applicants[0]) : '',
                openingDate: String(data.openingDate || ""),
                name: memberData.name || "",
                phone: memberData.phone || "",
                address: memberData.address || "",
                uuid: memberData.uuid || "",
                loanAmount: Number(data.disbursement) || Number(data.loanAmount) || Number(data.amount) || 0,
                disbursementDate: String(data.disbursementDate || data.loanDate || ""),
                totalEMI: totalEMICount,
                emiAmount: emiAmt,
                principleEMI: Number(data.principleEMI || data.principleAmount || 0),
                interestEMI: Number(data.interestEMI || data.interestAmount || 0),
                paidEMI: Number(data.paidEMI || 0),
                emiMode: String(data.planDetails?.emiMode || ""),
                remainingBalance: remainingBalance,
                currentDemand: currentDemand,
            });
        }

        const [searchByName, searchByPhone, searchByAadhar, searchByPAN, searchByVoter] = await Promise.all([
            db.collection(bankId).doc('kyc').collection('member-kyc').where('name', '>=', searchKeyword).where('name', '<', nextValue).get(),
            db.collection(bankId).doc('kyc').collection('member-kyc').where('phone', '>=', searchKeyword).where('phone', '<', nextValue).get(),
            db.collection(bankId).doc('kyc').collection('member-kyc').where('aadhar', '>=', searchKeyword).where('aadhar', '<', nextValue).get(),
            db.collection(bankId).doc('kyc').collection('member-kyc').where('pan', '>=', searchKeyword).where('pan', '<', nextValue).get(),
            db.collection(bankId).doc('kyc').collection('member-kyc').where('voter', '>=', searchKeyword).where('voter', '<', nextValue).get(),
        ]);

        const processSearchDocs = (snap) => {
            snap.forEach(doc => {
                if (!memberIds.has(doc.id)) {
                    memberIds.add(doc.id);
                    memberList.push({ id: doc.id, ...doc.data(), searchType: 'member' });
                }
            });
        };

        processSearchDocs(searchByName);
        processSearchDocs(searchByPhone);
        processSearchDocs(searchByAadhar);
        processSearchDocs(searchByPAN);
        processSearchDocs(searchByVoter);

        for (let i = 0; i < memberList.length; i++) {
            if (memberList[i].searchType === 'account') continue;

            const accountRef = await db.collection(bankId).doc('accounts').collection('loan').where('applicants', 'array-contains', memberList[i].id).get();
            accountRef.forEach(doc => {
                const data = doc.data();
                const isNotPendingOrRejected = !['pending', 'approve', 'reject'].includes(data.status);
                if (!data.closed && isNotPendingOrRejected) {
                    if (data.associatedEmployee !== uid) {
                        console.log(`🔎 [getAccountForDropdown] Loan Account ${data.account || doc.id} belongs to ${data.associatedEmployee}, not ${uid}. Access denied.`);
                        return; // Continue to next doc
                    }

                    // Calculate remaining balance and current demand (matches mpanel-web logic)
                    const totalEMICount = Number(data.totalEMI || data.emiCount || 0);
                    const emiAmt = parseFloat(data.emiAmount || 0);
                    const currentPaidTotal = parseFloat(data.currentPaidTotal || 0);
                    const remainingBalance = Math.max(0, parseFloat(((totalEMICount * emiAmt) - currentPaidTotal).toFixed(2)));

                    const emiSchedule = data.emiSchedule || [];
                    const todayStr = new Date().toISOString().split('T')[0];
                    const arrear = emiSchedule
                        .filter(e => e.dueDate < todayStr)
                        .reduce((sum, e) => sum + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0);
                    const todayEMI = emiSchedule.find(e => e.dueDate === todayStr && e.status !== 'paid');
                    const todayDemand = todayEMI ? (parseFloat(todayEMI.amount || 0) - parseFloat(todayEMI.paidAmount || 0)) : 0;
                    const currentDemand = parseFloat((todayDemand + arrear).toFixed(2));

                    applicableAccounts.push({
                        accountNumber: String(data.account || doc.id),
                        accountType: 'loan',
                        memberId: String(memberList[i].id || ''),
                        openingDate: String(data.openingDate || ""),
                        name: memberList[i].name,
                        phone: memberList[i].phone,
                        address: memberList[i].address,
                        uuid: memberList[i].uuid,
                        loanAmount: Number(data.disbursement) || Number(data.loanAmount) || Number(data.amount) || 0,
                        disbursementDate: String(data.disbursementDate || data.loanDate || ""),
                        totalEMI: totalEMICount,
                        emiAmount: emiAmt,
                        principleEMI: Number(data.principleEMI || data.principleAmount || 0),
                        interestEMI: Number(data.interestEMI || data.interestAmount || 0),
                        paidEMI: Number(data.paidEMI || 0),
                        emiMode: String(data.planDetails?.emiMode || ""),
                        remainingBalance: remainingBalance,
                        currentDemand: currentDemand,
                    });
                }
            });
        }

        return applicableAccounts;
    }

    async createLoanAccount(bankId, reqBody) {
        const { memberId, loanAmount, interestRate, totalEMI, openingDate, schemeCode, applicants, emiMode } = reqBody;
        const systemDate = getSystemDate();
        let createdAccountNumber = '';

        await db.runTransaction(async (t) => {
            const iteratorRef = db.collection(bankId).doc("admin").collection("iterator").doc("loan");
            const piRef = db.collection(bankId).doc("admin").collection("transIterator").doc(systemDate);
            const planDocRef = db.collection(bankId).doc("admin").collection("service-plan").doc("loan");

            const [iteratorInfo, piInfo, planDoc] = await Promise.all([
                t.get(iteratorRef),
                t.get(piRef),
                t.get(planDocRef),
            ]);

            if (!iteratorInfo.exists) throw new Error("Iterator document not found.");
            if (!planDoc.exists) throw new Error("Service plan document not found.");

            const iteratorData = iteratorInfo.data();
            const accountNumber = formatIteratorId(iteratorData);
            createdAccountNumber = accountNumber;
            const transactionId = piInfo.exists ? parseInt(piInfo.data().value) + 1 : getISTTransactionPrefix() + 1;

            const selectedPlan = planDoc.data()[schemeCode];
            if (!selectedPlan) throw new Error(`Plan "${schemeCode}" not found.`);

            await t.update(iteratorRef, {
                value: getNextIteratorValue(iteratorData, (parseInt(iteratorData.value, 10) || 1) + 1),
                isUsed: true
            });
            await t.set(piRef, { value: transactionId });

            const queueRef = db.collection(bankId).doc("approval-queue").collection('loan').doc(accountNumber);
            
            // Recompute values
            const interestAmount = Math.round(Number(loanAmount) * (Number(interestRate) / 100));
            const totalPayable = Math.round(Number(loanAmount) + interestAmount);
            const emiAmount = Math.round(totalPayable / Number(totalEMI));

            const principleEMI = Math.round(Number(loanAmount) / Number(totalEMI));
            const interestEMI = Math.round(interestAmount / Number(totalEMI));

            const memberDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(memberId).get();
            const memberData = memberDoc.exists ? memberDoc.data() : {};

            const baseAccountData = {
                account: accountNumber,
                balance: Number(loanAmount),
                accountType: 'loan',
                loanDate: openingDate,
                amount: Number(loanAmount),
                applicants,
                planDetails: selectedPlan,
                closed: false,
                status: 'pending',
                disbursement: 0,
                emiCount: Number(totalEMI),
                interestRate: Number(interestRate),
                totalEMI: Number(totalEMI),
                emiAmount,
                principleEMI,
                interestEMI,
                memberData: {
                    name: memberData.name || '',
                    phone: memberData.phone || '',
                    address: memberData.address || '',
                    uuid: memberData.uuid || '',
                },
                createdAt: getISTISOString(),
                updatedAt: getISTISOString(),
            };

            t.set(queueRef, baseAccountData);
        });

        return createdAccountNumber;
    }

    async getLoanPlans(bankIdSelf) {
        const plans = [];
        const mainBranchRef = db.collection('admin').doc('organization').collection('banks').doc(bankIdSelf);
        const mainBranchInfo = await mainBranchRef.get();
        const bankId = mainBranchInfo.data().mainBranchId || bankIdSelf;

        const planRef = db.collection(bankId).doc('admin').collection('service-plan').doc('loan');
        const planSnapshot = await planRef.get();

        if (planSnapshot.exists) {
            const planData = planSnapshot.data();
            Object.keys(planData).forEach(key => {
                plans.push({
                    ...planData[key],
                    id: key,
                    label: `${planData[key].schemeName} - ${key}`,
                });
            });
        }
        return plans;
    }

    async getAccountsDetailsForTransaction(bankId, accountNumber) {
        const accountRef = db.collection(bankId).doc('accounts').collection('loan').doc(accountNumber);
        const accountSnapshot = await accountRef.get();
        
        if (!accountSnapshot.exists) {
            return null;
        }

        const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accountSnapshot.data().applicants[0]).get();
        
        return {
            accountNumber: String(accountSnapshot.id),
            accountType: String(accountSnapshot.data().accountType || 'loan' || ""),
            applicants: Array.isArray(accountSnapshot.data().applicants) ? accountSnapshot.data().applicants.join(', ') : "",
            balance: Number(accountSnapshot.data().balance || 0),
            name: kycInfo.exists ? kycInfo.data().name : "",
            phone: kycInfo.exists ? `${kycInfo.data().phone}` : "",
            uuid: kycInfo.exists ? kycInfo.data().uuid : "",
            emiAmount: Number(accountSnapshot.data().emiAmount || 0),
            loanAmount: Number(accountSnapshot.data().loanAmount) || Number(accountSnapshot.data().applyAmount) || Number(accountSnapshot.data().amount) || Number(accountSnapshot.data().disbursement) || 0,
            disbursement: Number(accountSnapshot.data().disbursement) || 0,
            disbursementAmount: Number(accountSnapshot.data().disbursement) || 0,
        };
    }

    async createTransaction(bankId, reqBody) {
        const { accountNumber, amount, description, method, bankAccountId, bankName, bankAccountNumber, uid, gpsLocation } = reqBody;
        const normalizedMethod = (method || 'cash').toLowerCase() === 'bank' ? 'bank' : 'cash';
        const date = getSystemDate();
        const type = 'loan';

        return await db.runTransaction(async (t) => {
            const accountRef = db.collection(bankId).doc('accounts').collection('loan').doc(accountNumber);
            const accountSnapshot = await accountRef.get();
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

            const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accountSnapshot.data().applicants[0]).get();
            const transRef = db.collection(bankId).doc('app-transaction').collection('loan').doc(transactionId.toString());
            
            t.set(transRef, {
                transactionId: transactionId.toString(),
                accountNumber: String(accountSnapshot.id),
                accountType: String(accountSnapshot.data().accountType || 'loan' || ""),
                name: kycInfo.exists ? kycInfo.data().name : "",
                phone: kycInfo.exists ? `${kycInfo.data().phone}` : "",
                amount: Number(amount),
                description: description,
                method: normalizedMethod,
                ...(normalizedMethod === 'bank' && bankAccountId
                    ? {
                        bankAccountId: String(bankAccountId),
                        bankName: String(bankName || ''),
                        bankAccountNumber: String(bankAccountNumber || ''),
                    }
                    : {}),
                date: date,
                createdAt: getISTISOString(),
                type: 'credit',
                createdBy: uid,
                gpsLocation: gpsLocation || null,
            });

            return transactionId.toString();
        });
    }

    async getPlans(bankId, loanType = 'loan') {
        const docType = (loanType === 'group' || loanType === 'group-loan')
            ? 'group-loan'
            : 'loan';
        const mainBranchRef = db.collection('admin').doc('organization').collection('banks').doc(bankId);
        const mainBranchSnapshot = await mainBranchRef.get();
        const effectiveBankId = mainBranchSnapshot.exists
            ? (mainBranchSnapshot.data().mainBranchId || bankId)
            : bankId;

        const planRef = db.collection(effectiveBankId).doc('admin').collection('service-plan').doc(docType);
        const planSnapshot = await planRef.get();

        if (!planSnapshot.exists) {
            return [];
        }

        const planData = planSnapshot.data();
        return Object.keys(planData).map(key => ({
            ...planData[key],
            id: key,
            label: `${planData[key].name} - ${key}`,
        }));
    }

    async findOpenLoanForMember(bankId, memberId) {
        const idStr = String(memberId).trim();
        if (!idStr) return null;

        const [loanSnap, groupLoanSnap] = await Promise.all([
            db.collection(bankId).doc('accounts').collection('loan')
                .where('applicants', 'array-contains', idStr).get(),
            db.collection(bankId).doc('accounts').collection('group-loan')
                .where('applicants', 'array-contains', idStr).get(),
        ]);

        const checkDocs = (snap, typeLabel) => {
            for (const doc of snap.docs) {
                const data = doc.data();
                if (data.closed !== true && data.status !== 'closed' && data.status !== 'reject') {
                    return {
                        accountNumber: doc.id,
                        accountType: typeLabel,
                        status: (data.status || 'active').toString(),
                    };
                }
            }
            return null;
        };

        return checkDocs(loanSnap, 'Personal Loan') || checkDocs(groupLoanSnap, 'Group Loan');
    }

    async submitLoanApplication(bankId, employeeUid, payload) {
        const {
            memberId,
            amount,
            loanDate,
            firstEmiDate,
            planDetails = {},
            guarantor = {},
            description = '',
        } = payload;

        const principal = parseFloat(amount || 0);
        if (!memberId || !(principal > 0)) {
            throw new Error('Member and valid loan amount are required.');
        }

        const systemDate = getSystemDate();
        if (!firstEmiDate || firstEmiDate < systemDate) {
            throw new Error('First EMI Date is required and cannot be in the past.');
        }

        const kycSnap = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(String(memberId)).get();
        if (!kycSnap.exists) {
            throw new Error(`Member ${memberId} not found.`);
        }
        const memberData = { id: kycSnap.id, ...kycSnap.data() };

        const openLoan = await this.findOpenLoanForMember(bankId, memberId);
        if (openLoan) {
            throw new Error(
                `${memberData.name || memberId}-er ${openLoan.accountType} account (${openLoan.accountNumber}) akhono close hoyni.`
            );
        }

        const tenure = parseInt(planDetails.emiCount || payload.emiCount || 0, 10);
        const annualInterestRate = parseFloat(planDetails.interestRate || 0);
        const rawMethod = (planDetails.calculationMethod || '').toString().toUpperCase();
        const interestType = rawMethod === 'REDUCING' ? 'Reducing EMI' : 'Flat EMI';
        const emiPayout = (planDetails.emiMode || 'monthly').toLowerCase();

        let emiAmount = 0;
        let principleEMI = 0;
        let interestEMI = 0;
        if (tenure > 0 && annualInterestRate >= 0) {
            const calc = loanCalculateService.calculatePlan({
                loanAmount: principal,
                tenure,
                annualInterestRate,
                interestType,
                emiPayout,
                firstEmiDate: firstEmiDate || '',
            });
            emiAmount = parseFloat(calc.emiAmount || 0);
            principleEMI = parseFloat(calc.principleEMI || 0);
            interestEMI = parseFloat(calc.interestEMI || 0);
        }

        const charges = loanCalculateService.calculateCharges(principal, {
            processingFeeRate: planDetails.processingFee,
            documentationFee: planDetails.documentationFee || planDetails.legalFee,
            insuranceFeeRate: planDetails.insuranceFeeRate,
            gstRate: planDetails.gstRate,
        });

        const effectiveLoanDate = loanDate || systemDate;

        const formData = {
            loanDate: effectiveLoanDate,
            accountType: 'loan',
            memberId: String(memberId),
            memberName: memberData.name || '',
            uuid: memberData.uuid || '#',
            amount: principal,
            emiAmount,
            principleEMI,
            interestEMI,
            loanTerm: tenure,
            emiCount: tenure,
            firstEmiDate: firstEmiDate || '',
            planDetails,
            guarantor,
            deductionDetails: {
                processingFee: parseFloat(charges.processingFee || 0),
                documentationFee: parseFloat(charges.documentationFee || 0),
                gst: parseFloat(charges.gst || 0),
                insuranceAmount: parseFloat(charges.insuranceAmount || 0),
            },
            description: description || '',
            associatedEmployee: memberData.associatedEmployee || employeeUid,
        };

        return await db.runTransaction(async (t) => {
            const piRef = db.collection(bankId).doc('admin').collection('transIterator').doc(systemDate);
            const iteratorRef = db.collection(bankId).doc('admin').collection('iterator').doc('loan');

            const [piDoc, iteratorSnap] = await Promise.all([
                t.get(piRef),
                t.get(iteratorRef),
            ]);

            if (!iteratorSnap.exists) {
                throw new Error('Loan account iterator not initialized in admin settings.');
            }

            const transactionId = piDoc.exists
                ? parseInt(piDoc.data().value, 10) + 1
                : getISTTransactionPrefix(systemDate) + 1;

            const iteratorData = iteratorSnap.data();
            const accountNumber = formatIteratorId(iteratorData);
            const nextValue = getNextIteratorValue(iteratorData, (parseInt(iteratorData.value, 10) || 1) + 1);

            t.set(piRef, { value: transactionId });
            t.update(iteratorRef, { value: nextValue, isUsed: true });

            const accountRef = db.collection(bankId).doc('accounts').collection('loan').doc(accountNumber);
            t.set(accountRef, {
                formData,
                account: accountNumber,
                documents: [],
                status: 'pending',
                applicants: [String(memberId)],
                applyAmount: principal,
                closed: false,
                memberData,
                associatedEmployee: memberData.associatedEmployee || employeeUid,
                loanDate: effectiveLoanDate,
                createdAt: getISTISOString(),
                createdBy: employeeUid,
                isUpdated: false,
                description: description || '',
            });

            return { accountNumber };
        });
    }

}

module.exports = new LoanService();
