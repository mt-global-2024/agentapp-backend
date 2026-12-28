const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate } = require('../../routes/helper/dateHelper');

/**
 * Robust date parser supporting YYYY-MM-DD, DD-MM-YYYY, and Date strings.
 */
const parseDate = (dStr) => {
    if (!dStr) return null;
    const str = String(dStr).trim();
    const separator = str.includes('-') ? '-' : (str.includes('/') ? '/' : (str.includes('.') ? '.' : null));
    if (separator) {
        const parts = str.split(separator);
        if (parts.length >= 3) {
            if (parts[0].length === 4) {
                // YYYY-MM-DD
                return new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
            } else if (parts[2].length === 4) {
                // DD-MM-YYYY
                return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
            }
        }
    }
    const d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
};

/**
 * Standardize date string to YYYY-MM-DD.
 */
const toStandardDateString = (dateObj) => {
    if (!dateObj || isNaN(dateObj.getTime())) return '';
    const yyyy = dateObj.getFullYear();
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

/**
 * Clean and extract a 10-digit phone number.
 * Follows the proven web app normalization logic:
 * strips leading 0s, 91 country codes, non-digits, and returns exactly 10 digits.
 */
const extract10DigitPhone = (rawPhone) => {
    if (!rawPhone && rawPhone !== 0) return '';
    let digits = String(rawPhone).trim().replace(/\D/g, '');
    if (digits.startsWith('0')) {
        digits = digits.replace(/^0+/, '');
    }
    if (digits.length === 12 && digits.startsWith('91')) {
        return digits.slice(2);
    }
    if (digits.length >= 10) {
        return digits.slice(-10);
    }
    return digits;
};

class DemandSheetService {
    /**
     * Unified entry point for Agent Demand Sheets.
     */
    async getDemandSheet(bankId, agentId, targetDate, type = 'loan', loanType = '') {
        const date = targetDate || getSystemDate();

        let agentObj = {
            uid: agentId || '',
            name: 'Officer',
            email: '-'
        };
        if (agentId) {
            try {
                const userDoc = await db.collection(bankId).doc('admin').collection('users').doc(agentId).get();
                if (userDoc.exists) {
                    const uData = userDoc.data() || {};
                    agentObj.name = uData.name || uData.displayName || uData.userName || 'Officer';
                    agentObj.email = uData.email || '-';
                    agentObj.phone = uData.phone || '-';
                }
            } catch (err) {
                console.warn('Error fetching agent details for demand sheet:', err.message);
            }
        }

        if (type === 'group-loan') {
            return await this.getGroupLoanDemandSheet(bankId, agentId, date, loanType, agentObj);
        } else if (type === 'deposit') {
            return await this.getDepositDemandSheet(bankId, agentId, date, agentObj);
        } else {
            return await this.getLoanDemandSheet(bankId, agentId, date, loanType, agentObj);
        }
    }

    /**
     * Individual Loan Demand Sheet for assigned agent.
     */
    async getLoanDemandSheet(bankId, agentId, targetDateString, requestedLoanType = '', agentObj = null) {
        const targetDateObj = parseDate(targetDateString);
        if (!targetDateObj) {
            throw new Error('Invalid target date provided');
        }

        const accountsRef = db.collection(bankId).doc('accounts').collection('loan');
        let query = accountsRef;
        if (agentId) {
            query = query.where('associatedEmployee', '==', agentId);
        }
        const accountsSnapshot = await query.get();

        const demandRows = [];
        const missingClientIds = new Set();

        for (const doc of accountsSnapshot.docs) {
            const loan = doc.data();
            const accountNo = String(doc.id);

            // Filter out closed, pending, approved (undisbursed), or rejected accounts
            const isClosed = loan.closed === true || loan.closed === 'true';
            if (isClosed) continue;
            if (['pending', 'approve', 'reject'].includes(loan.status)) continue;

            // Filter by EMI frequency mode if specified
            const emiFreq = (loan.planDetails?.emiInterval || loan.planDetails?.emiMode || loan.emiMode || 'monthly').toString().toLowerCase();
            if (requestedLoanType && !emiFreq.includes(requestedLoanType.toLowerCase())) continue;

            const emiSchedule = loan.emiSchedule || [];
            if (emiSchedule.length === 0) continue;

            // 1. Calculate Arrears: past due installments where dueDate < targetDate
            const arrear = emiSchedule
                .filter(e => {
                    const dueObj = parseDate(e.dueDate);
                    return dueObj && dueObj < targetDateObj;
                })
                .reduce((sum, e) => {
                    const instAmt = parseFloat(e.amount || 0);
                    const paidAmt = parseFloat(e.paidAmount || 0);
                    return sum + Math.max(0, instAmt - paidAmt);
                }, 0);

            // 2. Target EMI due today
            const targetEMI = emiSchedule.find(e => {
                const dueObj = parseDate(e.dueDate);
                return dueObj && dueObj.getTime() === targetDateObj.getTime();
            });

            // Include if due today OR in arrears
            if (targetEMI || arrear > 0) {
                const emiAmount = parseFloat(loan.emiAmount || 0);
                const currentDemand = targetEMI ? Math.max(0, parseFloat(targetEMI.amount || 0) - parseFloat(targetEMI.paidAmount || 0)) : 0;
                const totalDemand = currentDemand + arrear;

                if (totalDemand <= 0) continue; // Fully paid up

                // Calculate Paid EMIs
                const paidEMIs = emiSchedule.filter(e => e.status === 'paid').length;
                const totalEMIs = emiSchedule.length;

                // Calculate Overdue Days and oldest unpaid date
                let overdueDays = 0;
                let actualDueDate = targetDateString;
                const oldestUnpaid = emiSchedule.find(e => {
                    const dueObj = parseDate(e.dueDate);
                    return dueObj && dueObj < targetDateObj && (e.status === 'unpaid' || e.status === 'partial' || (parseFloat(e.paidAmount || 0) < parseFloat(e.amount || 0)));
                });

                if (oldestUnpaid) {
                    const oldestDateObj = parseDate(oldestUnpaid.dueDate);
                    if (oldestDateObj) {
                        actualDueDate = toStandardDateString(oldestDateObj);
                        const diffMs = targetDateObj.getTime() - oldestDateObj.getTime();
                        overdueDays = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
                    }
                }

                const clientId = Array.isArray(loan.applicants) && loan.applicants.length > 0 ? String(loan.applicants[0]) : (loan.cif || loan.memberId || '-');
                let clientName = (loan.name || loan.memberName || '').toString().trim();
                let phone = (loan.phone || loan.mobile || '').toString().trim();

                if (clientId && clientId !== '-') {
                    missingClientIds.add(clientId);
                }

                demandRows.push({
                    accountNumber: accountNo,
                    accountType: 'loan',
                    clientId: clientId,
                    clientName: clientName || accountNo,
                    phone: phone || '-',
                    clientPhone: phone || '-',
                    loanAmount: parseFloat(loan.loanAmount || loan.applyAmount || loan.amount || loan.disbursement || 0),
                    disbursement: parseFloat(loan.disbursement || 0),
                    installmentAmount: emiAmount,
                    arrear: parseFloat(arrear.toFixed(2)),
                    arrears: parseFloat(arrear.toFixed(2)),
                    demandCurrent: parseFloat(currentDemand.toFixed(2)),
                    currentDemand: parseFloat(currentDemand.toFixed(2)),
                    totalDemand: parseFloat(totalDemand.toFixed(2)),
                    totalCollectable: parseFloat(totalDemand.toFixed(2)),
                    status: arrear > 0 ? "OVERDUE" : "DUE",
                    date: actualDueDate,
                    overdueDays: overdueDays,
                    emisPaid: `${paidEMIs} / ${totalEMIs}`,
                    emiMode: emiFreq,
                });
            }
        }

        // Batch resolve missing client info from member-kyc
        if (missingClientIds.size > 0) {
            const kycMap = await this.batchFetchMemberKyc(bankId, Array.from(missingClientIds));
            demandRows.forEach(row => {
                const kyc = kycMap[row.clientId];
                if (kyc) {
                    if (!row.clientName || row.clientName === row.accountNumber || row.clientName === '-') {
                        row.clientName = kyc.name || row.clientName;
                    }
                    const rawP = kyc.phone || row.phone;
                    const p10 = extract10DigitPhone(rawP);
                    row.phone = p10 || row.phone || '-';
                    row.clientPhone = p10 || row.phone || '-';
                    if (kyc.address) row.clientAddress = kyc.address;
                } else {
                    const p10 = extract10DigitPhone(row.phone);
                    row.phone = p10 || row.phone || '-';
                    row.clientPhone = p10 || row.phone || '-';
                }
            });
        } else {
            demandRows.forEach(row => {
                const p10 = extract10DigitPhone(row.phone);
                row.phone = p10 || row.phone || '-';
                row.clientPhone = p10 || row.phone || '-';
            });
        }

        return this.formatSummary(targetDateString, 'loan', demandRows, agentObj);
    }

    /**
     * Group Loan Demand Sheet for assigned agent.
     */
    async getGroupLoanDemandSheet(bankId, agentId, targetDateString, requestedLoanType = '', agentObj = null) {
        const targetDateObj = parseDate(targetDateString);
        if (!targetDateObj) {
            throw new Error('Invalid target date provided');
        }

        const accountsRef = db.collection(bankId).doc('accounts').collection('group-loan');
        let query = accountsRef;
        if (agentId) {
            query = query.where('associatedEmployee', '==', agentId);
        }
        const accountsSnapshot = await query.get();

        const demandRows = [];
        const missingKycIds = new Set();

        for (const doc of accountsSnapshot.docs) {
            const loan = doc.data();
            const accountNo = String(doc.id);

            const isClosed = loan.closed === true || loan.closed === 'true';
            if (isClosed) continue;
            if (loan.status !== 'disbursed') continue;

            const emiFreq = (loan.planDetails?.emiMode || loan.emiMode || 'monthly').toString().toLowerCase();
            if (requestedLoanType && !emiFreq.includes(requestedLoanType.toLowerCase())) continue;

            const emiSchedule = loan.emiSchedule || [];
            if (emiSchedule.length === 0) continue;

            const arrear = emiSchedule
                .filter(e => {
                    const dueObj = parseDate(e.dueDate);
                    return dueObj && dueObj < targetDateObj;
                })
                .reduce((sum, e) => {
                    const instAmt = parseFloat(e.amount || 0);
                    const paidAmt = parseFloat(e.paidAmount || 0);
                    return sum + Math.max(0, instAmt - paidAmt);
                }, 0);

            const targetEMI = emiSchedule.find(e => {
                const dueObj = parseDate(e.dueDate);
                return dueObj && dueObj.getTime() === targetDateObj.getTime();
            });

            if (targetEMI || arrear > 0) {
                const emiAmount = parseFloat(loan.emiAmount || 0);
                const currentDemand = targetEMI ? Math.max(0, parseFloat(targetEMI.amount || 0) - parseFloat(targetEMI.paidAmount || 0)) : 0;
                const totalDemand = currentDemand + arrear;

                if (totalDemand <= 0) continue;

                const paidEMIs = emiSchedule.filter(e => e.status === 'paid').length;
                const totalEMIs = emiSchedule.length;

                let overdueDays = 0;
                let actualDueDate = targetDateString;
                const oldestUnpaid = emiSchedule.find(e => {
                    const dueObj = parseDate(e.dueDate);
                    return dueObj && dueObj < targetDateObj && (e.status === 'unpaid' || e.status === 'partial' || (parseFloat(e.paidAmount || 0) < parseFloat(e.amount || 0)));
                });

                if (oldestUnpaid) {
                    const oldestDateObj = parseDate(oldestUnpaid.dueDate);
                    if (oldestDateObj) {
                        actualDueDate = toStandardDateString(oldestDateObj);
                        const diffMs = targetDateObj.getTime() - oldestDateObj.getTime();
                        overdueDays = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
                    }
                }

                // Resolve Member Name, Group Name and Contact
                const groupName = loan.groupName || 'Group Loan';
                let memberName = (loan.memberName || loan.name || '').toString().trim();
                let contactPhone = 'N/A';
                let contactMemberId = '';

                if (Array.isArray(loan.memberData) && loan.memberData.length > 0) {
                    const headMember = loan.memberData.find(m => m.isGroupHead) || loan.memberData[0];
                    memberName = (headMember.name || headMember.memberName || memberName || '').toString().trim();
                    contactPhone = headMember.phone || headMember.mobile || 'N/A';
                    contactMemberId = String(headMember.id || headMember.memberId || headMember.kyc || '').trim();
                }

                if ((contactPhone === 'N/A' || !memberName) && contactMemberId) {
                    missingKycIds.add(contactMemberId);
                }

                demandRows.push({
                    accountNumber: accountNo,
                    accountType: 'group-loan',
                    clientId: contactMemberId || loan.groupId || '-',
                    clientName: memberName || groupName,
                    memberId: contactMemberId,
                    memberName: memberName || groupName,
                    phone: contactPhone,
                    clientPhone: contactPhone,
                    loanAmount: parseFloat(loan.disbursement || loan.loanAmount || loan.amount || 0),
                    installmentAmount: emiAmount,
                    arrear: parseFloat(arrear.toFixed(2)),
                    arrears: parseFloat(arrear.toFixed(2)),
                    demandCurrent: parseFloat(currentDemand.toFixed(2)),
                    currentDemand: parseFloat(currentDemand.toFixed(2)),
                    totalDemand: parseFloat(totalDemand.toFixed(2)),
                    totalCollectable: parseFloat(totalDemand.toFixed(2)),
                    status: arrear > 0 ? "OVERDUE" : "DUE",
                    date: actualDueDate,
                    overdueDays: overdueDays,
                    emisPaid: `${paidEMIs} / ${totalEMIs}`,
                    emiMode: emiFreq,
                    groupId: loan.groupId || '',
                    groupName: groupName,
                });
            }
        }

        if (missingKycIds.size > 0) {
            const kycMap = await this.batchFetchMemberKyc(bankId, Array.from(missingKycIds));
            demandRows.forEach(row => {
                const kyc = kycMap[row.memberId] || kycMap[row.clientId];
                if (kyc) {
                    if ((!row.memberName || row.memberName === row.groupName) && kyc.name) {
                        row.clientName = kyc.name;
                        row.memberName = kyc.name;
                    }
                    const rawP = kyc.phone || row.phone;
                    const p10 = extract10DigitPhone(rawP);
                    row.phone = p10 || row.phone;
                    row.clientPhone = p10 || row.clientPhone;
                } else {
                    const p10 = extract10DigitPhone(row.phone);
                    row.phone = p10 || row.phone;
                    row.clientPhone = p10 || row.clientPhone;
                }
            });
        } else {
            demandRows.forEach(row => {
                const p10 = extract10DigitPhone(row.phone);
                row.phone = p10 || row.phone;
                row.clientPhone = p10 || row.clientPhone;
            });
        }

        return this.formatSummary(targetDateString, 'group-loan', demandRows, agentObj);
    }

    /**
     * Recurring Deposit (RD) Demand Sheet for assigned agent.
     */
    async getDepositDemandSheet(bankId, agentId, targetDateString, agentObj = null) {
        const targetDateObj = parseDate(targetDateString);
        if (!targetDateObj) {
            throw new Error('Invalid target date provided');
        }

        const accountsRef = db.collection(bankId).doc('accounts').collection('recurring-deposit');
        let query = accountsRef;
        if (agentId) {
            query = query.where('associatedEmployee', '==', agentId);
        }
        const accountsSnapshot = await query.get();

        const demandRows = [];
        const missingClientIds = new Set();

        for (const doc of accountsSnapshot.docs) {
            const acc = doc.data();
            const accountNo = String(doc.id);

            const isClosed = acc.status === 'Closed' || acc.closed === true;
            if (isClosed) continue;

            const schedule = acc.installmentSchedule || [];
            if (schedule.length === 0) continue;

            // Calculate arrears from past installments
            const arrear = schedule
                .filter(item => {
                    const dueObj = parseDate(item.dueDate);
                    return dueObj && dueObj < targetDateObj;
                })
                .reduce((sum, item) => {
                    const instAmt = parseFloat(item.amount || 0);
                    const paidAmt = parseFloat(item.paidAmount || 0);
                    return sum + Math.max(0, instAmt - paidAmt);
                }, 0);

            // Check if installment is due on target date
            const targetInstallment = schedule.find(item => {
                const dueObj = parseDate(item.dueDate);
                return dueObj && dueObj.getTime() === targetDateObj.getTime();
            });

            if (targetInstallment || arrear > 0) {
                const instAmount = parseFloat(acc.installmentAmount || acc.planDetails?.amount || 0);
                const currentDemand = targetInstallment ? Math.max(0, parseFloat(targetInstallment.amount || 0) - parseFloat(targetInstallment.paidAmount || 0)) : 0;
                const totalDemand = currentDemand + arrear;

                if (totalDemand <= 0) continue;

                let overdueDays = 0;
                let actualDueDate = targetDateString;
                const oldestUnpaid = schedule.find(item => {
                    const dueObj = parseDate(item.dueDate);
                    return dueObj && dueObj < targetDateObj && (item.status === 'pending' || item.status === 'partial' || (parseFloat(item.paidAmount || 0) < parseFloat(item.amount || 0)));
                });

                if (oldestUnpaid) {
                    const oldestDateObj = parseDate(oldestUnpaid.dueDate);
                    if (oldestDateObj) {
                        actualDueDate = toStandardDateString(oldestDateObj);
                        const diffMs = targetDateObj.getTime() - oldestDateObj.getTime();
                        overdueDays = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
                    }
                }

                const paidInstallments = schedule.filter(item => item.status === 'paid').length;
                const clientId = Array.isArray(acc.applicants) && acc.applicants.length > 0 ? String(acc.applicants[0]) : (acc.memberId || acc.cif || '-');
                let clientName = (acc.name || acc.memberName || '').toString().trim();
                let phone = (acc.phone || acc.mobile || '').toString().trim();

                if (!clientName || !phone || phone === '-' || clientName === accountNo) {
                    if (clientId && clientId !== '-') missingClientIds.add(clientId);
                }

                demandRows.push({
                    accountNumber: accountNo,
                    accountType: 'deposit',
                    clientId: clientId,
                    clientName: clientName || accountNo,
                    phone: phone || '-',
                    clientPhone: phone || '-',
                    loanAmount: parseFloat(acc.balance || 0), // Current RD Balance
                    installmentAmount: instAmount,
                    arrear: parseFloat(arrear.toFixed(2)),
                    arrears: parseFloat(arrear.toFixed(2)),
                    demandCurrent: parseFloat(currentDemand.toFixed(2)),
                    currentDemand: parseFloat(currentDemand.toFixed(2)),
                    totalDemand: parseFloat(totalDemand.toFixed(2)),
                    totalCollectable: parseFloat(totalDemand.toFixed(2)),
                    status: arrear > 0 ? 'OVERDUE' : 'DUE',
                    date: actualDueDate,
                    overdueDays: overdueDays,
                    emisPaid: `${paidInstallments} / ${schedule.length}`,
                    emiMode: 'monthly',
                });
            }
        }

        if (missingClientIds.size > 0) {
            const kycMap = await this.batchFetchMemberKyc(bankId, Array.from(missingClientIds));
            demandRows.forEach(row => {
                const kyc = kycMap[row.clientId];
                if (kyc) {
                    if (!row.clientName || row.clientName === row.accountNumber || row.clientName === '-') {
                        row.clientName = kyc.name || row.clientName;
                    }
                    const rawP = kyc.phone || row.phone;
                    const p10 = extract10DigitPhone(rawP);
                    row.phone = p10 || row.phone || '-';
                    row.clientPhone = p10 || row.phone || '-';
                    if (kyc.address) row.clientAddress = kyc.address;
                } else {
                    const p10 = extract10DigitPhone(row.phone);
                    row.phone = p10 || row.phone || '-';
                    row.clientPhone = p10 || row.phone || '-';
                }
            });
        } else {
            demandRows.forEach(row => {
                const p10 = extract10DigitPhone(row.phone);
                row.phone = p10 || row.phone || '-';
                row.clientPhone = p10 || row.phone || '-';
            });
        }

        return this.formatSummary(targetDateString, 'deposit', demandRows, agentObj);
    }

    /**
     * Batch fetch customer KYC information from member-kyc collection.
     */
    async batchFetchMemberKyc(bankId, memberIds) {
        const kycMap = {};
        if (!memberIds || memberIds.length === 0) return kycMap;

        const chunkSize = 10;
        for (let i = 0; i < memberIds.length; i += chunkSize) {
            const chunk = memberIds.slice(i, i + chunkSize);
            try {
                // Batch get via document references (fastest and most reliable)
                const refs = chunk.map(id => db.collection(bankId).doc('kyc').collection('member-kyc').doc(String(id)));
                const docs = await db.getAll(...refs);

                docs.forEach(doc => {
                    if (doc.exists) {
                        const data = doc.data() || {};
                        const rawPhone = data.phone || data.mobile || data.whatsAppNumber || '';
                        const phone10 = extract10DigitPhone(rawPhone);
                        kycMap[doc.id] = {
                            name: (data.name || data.displayName || '').trim(),
                            phone: phone10 || (rawPhone ? String(rawPhone).trim() : '-'),
                            address: (data.address || '').trim()
                        };
                    }
                });
            } catch (err) {
                console.warn('Batch fetch KYC getAll error, trying fallback:', err.message);
                try {
                    const snapshot = await db.collection(bankId).doc('kyc').collection('member-kyc')
                        .where(admin.firestore.FieldPath.documentId(), 'in', chunk)
                        .get();

                    snapshot.forEach(doc => {
                        const data = doc.data() || {};
                        const rawPhone = data.phone || data.mobile || data.whatsAppNumber || '';
                        const phone10 = extract10DigitPhone(rawPhone);
                        kycMap[doc.id] = {
                            name: (data.name || data.displayName || '').trim(),
                            phone: phone10 || (rawPhone ? String(rawPhone).trim() : '-'),
                            address: (data.address || '').trim()
                        };
                    });
                } catch (fallbackErr) {
                    console.warn('Fallback batch fetch KYC error:', fallbackErr.message);
                }
            }
        }
        return kycMap;
    }

    /**
     * Computes summary metrics and structures response.
     */
    formatSummary(dateString, type, rows, agentObj = null) {
        let dueAccounts = 0;
        let overdueAccounts = 0;
        let todayDemand = 0;
        let overdueAmount = 0;
        let totalCollectable = 0;

        rows.forEach(r => {
            const arrear = r.arrear || 0;
            const current = r.demandCurrent || 0;
            const total = r.totalDemand || 0;

            if (arrear > 0) {
                overdueAccounts++;
                overdueAmount += arrear;
            } else {
                dueAccounts++;
            }

            todayDemand += current;
            totalCollectable += total;
        });

        const summaryObj = {
            totalAccounts: rows.length,
            dueAccounts: dueAccounts,
            overdueAccounts: overdueAccounts,
            todayDemand: parseFloat(todayDemand.toFixed(2)),
            totalDemand: parseFloat(todayDemand.toFixed(2)),
            overdueAmount: parseFloat(overdueAmount.toFixed(2)),
            totalArrears: parseFloat(overdueAmount.toFixed(2)),
            totalCollectable: parseFloat(totalCollectable.toFixed(2)),
        };

        const resultObj = {
            status: true,
            success: true,
            date: dateString,
            type: type,
            agent: agentObj || { uid: '', name: 'Officer', email: '-' },
            summary: summaryObj,
            demands: rows,
            details: rows
        };

        return {
            ...resultObj,
            data: resultObj
        };
    }
}

module.exports = new DemandSheetService();
