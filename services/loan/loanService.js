const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate, getISTISOString, getISTTransactionPrefix } = require('../../routes/helper/dateHelper');

class LoanService {
    async getAccountTypes(bankId) {
        const accountTypesSnap = await db.collection(bankId).doc('accounts').listCollections();
        const accountTypes = accountTypesSnap.map(coll => coll.id);
        return accountTypes.filter(type => (type === 'loan' || type === 'group-loan'));
    }

    async getAllAccounts(bankId) {
        const accountRef = db.collection(bankId).doc('accounts').collection('loan');
        const accountSnapshot = await accountRef.get();
        let accounts = [];

        accountSnapshot.forEach(doc => {
            const data = doc.data();
            const isNotPendingOrRejected = !['pending', 'approve', 'reject'].includes(data.status);
            if (!data.closed && isNotPendingOrRejected) {
                accounts.push({
                    accountNumber: String(doc.id),
                    accountType: String(data.accountType || 'loan' || ""),
                    applicants: Array.isArray(data.applicants) ? data.applicants.join(', ') : "",
                    loanAmount: Number(data.disbursement) || Number(data.loanAmount) || Number(data.amount) || 0,
                    disbursementDate: String(data.disbursementDate || data.loanDate || ""),
                    totalEMI: Number(data.totalEMI || data.emiCount || 0),
                    paidEMI: Number(data.paidEMI || 0),
                    emiMode: String(data.planDetails?.emiMode || ""),
                });
            }
        });

        for (let i = 0; i < accounts.length; i++) {
            const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accounts[i].applicants).get();
            if (kycInfo.exists) {
                accounts[i].name = kycInfo.data().name;
                accounts[i].phone = `${kycInfo.data().phone}`;
                accounts[i].address = kycInfo.data().address;
                accounts[i].uuid = kycInfo.data().uuid;
            }
        }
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
            transactions.push({
                date: String(txData.date),
                amount: txAmount,
                emiCount: Number(txData.paidEMI) || 0,
                description: String(txData.narration),
                type: String(txData.type),
                method: String(txData.method),
                transactionId: String(doc.id),
            });
        });

        const accountData = accountSnapshot.data();
        const currentPaidTotal = Number(accountData.currentPaidTotal) || exactPaidAmount || 0;
        const totalEMICount = Number(accountData.totalEMI || accountData.emiCount || accountData.planDetails?.emiCount || 0);
        const emiAmount = Number(accountData.emiAmount || 0);
        const remainingBalance = Math.max(0, parseFloat(((totalEMICount * emiAmount) - currentPaidTotal).toFixed(2)));

        const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accountData.applicants[0]).get();
        
        return {
            accountNumber: String(accountSnapshot.id),
            accountType: String(accountData.accountType || 'loan' || ""),
            applicants: Array.isArray(accountData.applicants) ? accountData.applicants.join(', ') : "",
            balance: Number(accountData.balance || 0),
            loanAmount: Number(accountData.loanAmount) || Number(accountData.applyAmount) || Number(accountData.amount) || Number(accountData.disbursement) || 0,
            disbursement: Number(accountData.disbursement) || 0,
            disbursementAmount: Number(accountData.disbursement) || 0,
            disbursementDate: String(accountData.disbursementDate || accountData.loanDate || ""),
            totalEMI: totalEMICount,
            paidEMI: Number(accountData.paidEMI || 0),
            emiAmount: emiAmount,
            openingDate: String(accountData.openingDate || ""),
            name: kycInfo.data().name,
            fatherName: kycInfo.data().guardian,
            dob: String(kycInfo.data().dob),
            email: kycInfo.data().email,
            phone: `${kycInfo.data().phone}`,
            address: kycInfo.data().address,
            locationInfo: kycInfo.data().locationInfo || {},
            uuid: kycInfo.data().uuid,
            transactions: transactions,
            remainingBalance: remainingBalance,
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
            const nextEmiDate = nextEmi ? nextEmi.dueDate : 'N/A';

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

            const accountNumber = `${iteratorInfo.data().prefix || ""}${parseInt(iteratorInfo.data().value)}`;
            createdAccountNumber = accountNumber;
            const transactionId = piInfo.exists ? parseInt(piInfo.data().value) + 1 : getISTTransactionPrefix() + 1;

            const selectedPlan = planDoc.data()[schemeCode];
            if (!selectedPlan) throw new Error(`Plan "${schemeCode}" not found.`);

            await t.update(iteratorRef, { value: parseInt(iteratorInfo.data().value) + 1, isUsed: true });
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
        const { accountNumber, amount, description, uid, gpsLocation } = reqBody;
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

module.exports = new LoanService();
