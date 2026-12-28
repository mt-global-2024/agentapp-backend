const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate, getISTISOString, getISTTransactionPrefix } = require('../../routes/helper/dateHelper');
const loanCalculateService = require('../loan/loanCalculateService');
const loanService = require('../loan/loanService');
const { formatIteratorId, getNextIteratorValue } = require('../../utils/iteratorHelper');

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
            const nextEmiDate = nextEmi ? nextEmi.dueDate : '-';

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

    async getAllAccounts(bankId, employeeId, statusFilter = 'active') {
        let isAdmin = false;
        if (employeeId) {
            const empSnap = await db.collection(bankId).doc('admin').collection('users').doc(employeeId).get();
            if (empSnap.exists) {
                const role = empSnap.data().role;
                isAdmin = role === 'admin' || role === 'root';
            }
        }

        let query = db.collection(bankId).doc('accounts').collection('group-loan');
        if (employeeId && !isAdmin) {
            query = query.where('associatedEmployee', '==', employeeId);
        }

        const accountsSnapshot = await query.get();
        const todayStr = new Date().toISOString().split('T')[0];
        const normalizedFilter = ['pending', 'closed'].includes(statusFilter) ? statusFilter : 'active';
        const accounts = [];

        accountsSnapshot.forEach(doc => {
            const data = doc.data();
            if (data.status === 'reject') return;

            const isClosed = data.closed === true || data.status === 'closed';
            const isPending = !isClosed && ['pending', 'approve'].includes(data.status);
            const isActive = !isClosed && !isPending;

            if (normalizedFilter === 'pending' && !isPending) return;
            if (normalizedFilter === 'active' && !isActive) return;
            if (normalizedFilter === 'closed' && !isClosed) return;

            const memberList = Array.isArray(data.memberData) ? data.memberData : [];
            const firstMember = memberList.length > 0 ? memberList[0] : {};
            const memberName = (firstMember.name || firstMember.memberName || data.groupName || 'Member').toString();
            const memberId = (firstMember.id || firstMember.memberId || '').toString();
            const phone = (firstMember.phone || firstMember.mobile || '').toString();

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

            accounts.push({
                accountNumber: String(doc.id),
                accountType: 'group-loan',
                memberId,
                name: memberName,
                groupName: String(data.groupName || 'Group Loan'),
                groupId: String(data.groupId || ''),
                phone,
                planName: String(planDetails.name || data.scheme || ''),
                emiMode: String(planDetails.emiMode || ''),
                openingDate: String(data.disbursementDate || data.loanDate || ''),
                closedDate: String(data.closedDate || ''),
                loanAmount: Number(data.disbursement) || Number(data.loanAmount) || Number(data.amount) || 0,
                emiAmount,
                totalEMI,
                paidEMI,
                remainingBalance,
                arrear,
                status: computedStatus,
            });
        });

        accounts.sort((a, b) => b.accountNumber.localeCompare(a.accountNumber));
        return accounts;
    }

    async getAccountsDetails(bankId, accountNumber) {
        const transactions = [];
        const accountRef = db.collection(bankId).doc('accounts').collection('group-loan').doc(accountNumber);
        const accountSnapshot = await accountRef.get();
        
        if (!accountSnapshot.exists) {
            return null;
        }

        const transSnap = await accountRef.collection('transaction').get();
        transSnap.forEach(doc => {
            const txData = doc.data();
            const rawCreatedAt = txData.createdAt || txData.timestamp || '';
            const createdAtStr = rawCreatedAt && typeof rawCreatedAt.toDate === 'function'
                ? rawCreatedAt.toDate().toISOString()
                : String(rawCreatedAt || '');
            transactions.push({
                transactionId: String(doc.id),
                date: String(txData.transactionDate || txData.entryDate || txData.date || createdAtStr || ''),
                createdAt: createdAtStr,
                amount: Number(txData.amount || 0),
                principal: Number(txData.principle || txData.principalPaid || 0),
                interest: Number(txData.interest || txData.interestPaid || 0),
                emiCount: Number(txData.paidEMI || 0),
                description: String(txData.narration || txData.description || txData.type || ''),
                type: String(txData.type || ''),
                method: String(txData.method || ''),
                status: String(txData.status || 'authorized'),
            });
        });
        transactions.sort((a, b) => String(b.date || b.transactionId).localeCompare(String(a.date || a.transactionId)));

        const accountData = accountSnapshot.data();
        let name = accountData.groupName || 'Group Loan';
        let fatherName = '-';
        let dob = '-';
        let email = '-';
        let phone = '-';
        let address = '-';
        let locationInfo = {};
        let uuid = accountData.groupId || '';
        let memberId = '';

        if (accountData.memberData && accountData.memberData.length > 0) {
            const contactMember = accountData.memberData.find(m => m.isGroupHead) || accountData.memberData[0];
            const mid = contactMember.id || contactMember.memberId;
            if (mid) {
                memberId = String(mid);
                const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(mid.toString()).get();
                if (kycInfo.exists) {
                    name = accountData.groupName || kycInfo.data().name || 'Group Loan';
                    fatherName = kycInfo.data().guardian || '-';
                    dob = String(kycInfo.data().dob || '-');
                    email = kycInfo.data().email || '-';
                    phone = `${kycInfo.data().phone || kycInfo.data().mobile || '-'}`;
                    address = kycInfo.data().address || '-';
                    locationInfo = kycInfo.data().locationInfo || {};
                }
            }
        }
        
        const emiSchedule = accountData.emiSchedule || [];
        const todayStr = new Date().toISOString().split('T')[0];
        const arrear = parseFloat(
            emiSchedule
                .filter(e => e.dueDate < todayStr)
                .reduce((s, e) => s + (parseFloat(e.amount || 0) - parseFloat(e.paidAmount || 0)), 0)
                .toFixed(2)
        );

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
        const nextEmiDate = nextEmi ? nextEmi.dueDate : '-';
        const planDetails = accountData.planDetails || {};

        const totalLoanAmount = Number(accountData.loanAmount) || Number(accountData.amount) || 0;
        const currentPaidTotal = Number(accountData.currentPaidTotal) || 0;
        const paidPrincipal = parseFloat(Number(accountData.currentPaidPrincipal || accountData.totalPaidPrincipal || 0).toFixed(2));
        const paidInterest = parseFloat(Number(accountData.currentPaidInterest || accountData.totalPaidInterest || 0).toFixed(2));
        const totalEMICount = Number(accountData.totalEMI || accountData.emiCount || planDetails.emiCount || 0);
        const paidEMI = Number(accountData.paidEMI || 0);
        const emiAmount = Number(accountData.emiAmount || 0);
        const totalPayable = parseFloat((totalEMICount * emiAmount).toFixed(2));
        const remainingPrincipal = Math.max(0, parseFloat((totalLoanAmount - paidPrincipal).toFixed(2)));
        const remainingBalance = Math.max(0, parseFloat((totalPayable - currentPaidTotal).toFixed(2)));

        let overdueDays = 0;
        const oldestUnpaid = emiSchedule.find(e => (e.status === 'unpaid' || e.status === 'partial') && e.dueDate < todayStr);
        if (oldestUnpaid) {
            const diff = new Date(todayStr) - new Date(oldestUnpaid.dueDate);
            overdueDays = Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
        }

        const todayEMI = emiSchedule.find(e => e.dueDate === todayStr && e.status !== 'paid');
        const todayDemand = todayEMI ? (parseFloat(todayEMI.amount || 0) - parseFloat(todayEMI.paidAmount || 0)) : 0;
        const currentDemand = parseFloat((todayDemand + arrear).toFixed(2));

        const emiModeStr = String(accountData.emiCollection || planDetails.emiMode || accountData.emiMode || '-');

        return {
            accountNumber: String(accountSnapshot.id),
            accountType: String(accountData.accountType || 'group-loan'),
            memberId: memberId,
            applicants: Array.isArray(accountData.memberData) ? accountData.memberData.map(m => m.name || m.memberId || m.id).join(', ') : "",
            groupName: name,
            status: computedStatus,
            schemeName: accountData.planName || accountData.scheme || planDetails.name || 'Group Loan',
            loanType: planDetails.type || accountData.loanType || '-',
            openingDate: String(accountData.openingDate || accountData.loanDate || accountData.date || ''),
            disbursementDate: String(accountData.disbursementDate || accountData.loanDate || ''),
            loanAmount: totalLoanAmount,
            disbursementAmount: Number(accountData.disbursementAmount || accountData.disbursement || totalLoanAmount),
            interestRate: Number(accountData.interestRate ?? planDetails.interestRate ?? planDetails.interest ?? 0),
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
            transactions: transactions,
            uuid: uuid
        };
    }

    async createTransaction(bankId, reqBody) {
        const { accountNumber, amount, description, method, bankAccountId, bankName, bankAccountNumber, uid, gpsLocation } = reqBody;
        const normalizedMethod = (method || 'cash').toLowerCase() === 'bank' ? 'bank' : 'cash';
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

            const accData = accountSnapshot.data();
            const groupName = accData.groupName || 'Group Loan';
            const firstMember = Array.isArray(accData.memberData) && accData.memberData.length > 0
                ? (accData.memberData.find(m => m.isGroupHead) || accData.memberData[0])
                : null;
            const memberName = (firstMember && (firstMember.name || firstMember.memberName)) || groupName;

            const transRef = db.collection(bankId).doc('app-transaction').collection('group-loan').doc(transactionId.toString());
            
            t.set(transRef, {
                transactionId: transactionId.toString(),
                accountNumber: String(accountSnapshot.id),
                accountType: 'group-loan',
                name: memberName,
                groupName: groupName,
                phone: "",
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

    async submitGroupLoanApplication(bankId, employeeUid, payload) {
        const {
            groupId = '',
            groupName = '',
            loanDate,
            firstEmiDate = '',
            planDetails = {},
            distributionMode = 'split',
            amount = 0,
            memberData = [],
        } = payload;

        const selectedMembers = Array.isArray(memberData) ? memberData : [];
        if (selectedMembers.length === 0) {
            throw new Error('At least one member must be selected.');
        }

        const systemDate = getSystemDate();
        if (!firstEmiDate || firstEmiDate < systemDate) {
            throw new Error('First EMI Date is required and cannot be in the past.');
        }
        const effectiveLoanDate = loanDate || systemDate;
        const totalFormAmount = parseFloat(amount || 0);
        const mode = distributionMode === 'custom' ? 'custom' : 'split';

        let runningSplitTotal = 0;
        const preparedMembers = await Promise.all(selectedMembers.map(async (member, index) => {
            const memberId = (member.memberId || member.id || '').toString();
            let memberPrincipal = parseFloat(member.amount || 0);

            if (mode === 'split' || !(memberPrincipal > 0)) {
                if (selectedMembers.length === 1) {
                    memberPrincipal = totalFormAmount > 0 ? totalFormAmount : memberPrincipal;
                } else if (index === selectedMembers.length - 1 && totalFormAmount > 0) {
                    memberPrincipal = parseFloat((totalFormAmount - runningSplitTotal).toFixed(2));
                } else {
                    memberPrincipal = parseFloat((totalFormAmount / selectedMembers.length).toFixed(2));
                    runningSplitTotal += memberPrincipal;
                }
            } else {
                memberPrincipal = parseFloat(memberPrincipal.toFixed(2));
            }

            if (!(memberPrincipal > 0)) {
                throw new Error(`Invalid loan amount for member ${member.name || memberId || index + 1}.`);
            }

            let enriched = {
                ...member,
                id: member.id || memberId,
                memberId,
                amount: memberPrincipal.toFixed(2),
            };
            if (memberId) {
                const kycSnap = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(memberId).get();
                if (kycSnap.exists) {
                    const kyc = kycSnap.data();
                    enriched = {
                        ...enriched,
                        name: enriched.name || kyc.name || kyc.fullName || '',
                        phone: enriched.phone || kyc.phone || kyc.mobile || kyc.whatsAppNumber || '',
                        uuid: enriched.uuid || kyc.uuid || '',
                        guardian: enriched.guardian || kyc.guardian || kyc.fatherName || '',
                        address: enriched.address || kyc.address || '',
                        gender: enriched.gender || kyc.gender || '',
                        pan: enriched.pan || kyc.panNumber || kyc.pan || '',
                        associatedEmployee: kyc.associatedEmployee || employeeUid,
                    };
                }

                const openLoan = await loanService.findOpenLoanForMember(bankId, memberId);
                if (openLoan) {
                    throw new Error(
                        `${enriched.name || memberId}-er ${openLoan.accountType} account (${openLoan.accountNumber}) akhono close hoyni.`
                    );
                }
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
                    loanAmount: memberPrincipal,
                    tenure,
                    annualInterestRate,
                    interestType,
                    emiPayout,
                    firstEmiDate,
                });
                emiAmount = parseFloat(calc.emiAmount || 0);
                principleEMI = parseFloat(calc.principleEMI || 0);
                interestEMI = parseFloat(calc.interestEMI || 0);
            }

            const charges = loanCalculateService.calculateCharges(memberPrincipal, {
                processingFeeRate: planDetails.processingFee,
                documentationFee: planDetails.documentationFee || planDetails.legalFee,
                insuranceFeeRate: planDetails.insuranceFeeRate,
                gstRate: planDetails.gstRate,
            });

            return {
                member: enriched,
                memberId,
                principal: memberPrincipal,
                emiAmount,
                principleEMI,
                interestEMI,
                tenure,
                deductionDetails: {
                    processingFee: parseFloat(charges.processingFee || 0),
                    documentationFee: parseFloat(charges.documentationFee || 0),
                    gst: parseFloat(charges.gst || 0),
                    insuranceAmount: parseFloat(charges.insuranceAmount || 0),
                },
            };
        }));

        return await db.runTransaction(async (t) => {
            const iteratorRef = db.collection(bankId).doc('admin').collection('iterator').doc('group-loan');
            const iteratorInfo = await t.get(iteratorRef);
            if (!iteratorInfo.exists) {
                throw new Error('Group Loan Iterator not found. Please initialize in settings.');
            }

            const iteratorData = iteratorInfo.data();
            let currentValue = parseInt(iteratorData.value, 10) || 1;

            const allocatedAccounts = [];
            for (let i = 0; i < preparedMembers.length; i++) {
                let accountNo = '';
                let isUnique = false;
                while (!isUnique) {
                    accountNo = formatIteratorId(iteratorData, currentValue);
                    const existingDoc = await t.get(
                        db.collection(bankId).doc('accounts').collection('group-loan').doc(accountNo)
                    );
                    if (!existingDoc.exists) {
                        isUnique = true;
                    }
                    currentValue++;
                }
                allocatedAccounts.push(accountNo);
            }

            t.update(iteratorRef, {
                value: getNextIteratorValue(iteratorData, currentValue),
                isUsed: true,
            });

            const createdAt = getISTISOString();
            preparedMembers.forEach((entry, idx) => {
                const accountNo = allocatedAccounts[idx];
                const m = entry.member;
                const accountRef = db.collection(bankId).doc('accounts').collection('group-loan').doc(accountNo);
                t.set(accountRef, {
                    schemaVersion: 2,
                    accountNo,
                    account: accountNo,
                    accountType: 'group-loan',
                    loanDate: effectiveLoanDate,
                    groupId,
                    groupName,
                    memberId: entry.memberId,
                    memberName: m.name || '',
                    phone: m.phone || '',
                    uuid: m.uuid || '',
                    applicants: entry.memberId ? [entry.memberId] : [],
                    associatedEmployee: m.associatedEmployee || employeeUid,
                    amount: entry.principal,
                    loanAmount: entry.principal,
                    loanTerm: entry.tenure,
                    emiCount: entry.tenure,
                    emiAmount: entry.emiAmount,
                    principleEMI: entry.principleEMI,
                    interestEMI: entry.interestEMI,
                    firstEmiDate,
                    planDetails,
                    deductionDetails: entry.deductionDetails,
                    memberData: [m],
                    distributionMode: mode,
                    status: 'pending',
                    applicationBy: employeeUid,
                    createdBy: employeeUid,
                    createdAt,
                    closed: false,
                });
            });

            return { accountNos: allocatedAccounts };
        });
    }
}

module.exports = new GroupLoanService();
