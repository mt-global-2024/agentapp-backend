const admin = require("firebase-admin");
const db = admin.firestore();

class UtilsService {
    async getActiveCounts(bankId, employeeId) {
        // 1. Loans
        // Path: /{bankId}/accounts/loan
        // Criteria: associatedEmployee == employeeId && closed != true && status == 'disbursed'
        const loanSnapshot = await db.collection(bankId)
            .doc('accounts')
            .collection('loan')
            .where('associatedEmployee', '==', employeeId)
            .get();

        let activeLoanCount = 0;
        let totalLoanAmount = 0.0;

        loanSnapshot.forEach(doc => {
            const data = doc.data();
            const closed = data.closed;
            const status = String(data.status || '').toLowerCase();
            if (closed !== true && status === 'disbursed') {
                activeLoanCount++;
                totalLoanAmount += Number(data.loanAmount) || Number(data.amount) || Number(data.disbursement) || 0.0;
            }
        });

        // 2. Group Loans
        // Path: /{bankId}/accounts/group-loan
        // Criteria: associatedEmployee == employeeId && closed != true && status == 'disbursed'
        const groupLoanSnapshot = await db.collection(bankId)
            .doc('accounts')
            .collection('group-loan')
            .where('associatedEmployee', '==', employeeId)
            .get();

        let activeGroupLoanCount = 0;
        let totalGroupLoanAmount = 0.0;

        groupLoanSnapshot.forEach(doc => {
            const data = doc.data();
            const closed = data.closed;
            const status = String(data.status || '').toLowerCase();
            if (closed !== true && status === 'disbursed') {
                activeGroupLoanCount++;
                totalGroupLoanAmount += Number(data.loanAmount) || Number(data.amount) || Number(data.disbursement) || 0.0;
            }
        });

        // 3. RD / Deposit
        // Path: /{bankId}/accounts/recurring-deposit
        // Criteria: associatedEmployee == employeeId && status == 'active'
        const depositSnapshot = await db.collection(bankId)
            .doc('accounts')
            .collection('recurring-deposit')
            .where('associatedEmployee', '==', employeeId)
            .get();

        let activeDepositCount = 0;
        let totalDepositAmount = 0.0;

        depositSnapshot.forEach(doc => {
            const data = doc.data();
            const status = String(data.status || '').toLowerCase();
            if (status === 'active') {
                activeDepositCount++;
                totalDepositAmount += Number(data.balance) || Number(data.amount) || 0.0;
            }
        });

        return {
            activeLoanCount,
            totalLoanAmount,
            activeDepositCount,
            totalDepositAmount,
            activeGroupLoanCount,
            totalGroupLoanAmount
        };
    }

    async getBankAccounts(bankId) {
        const snapshot = await db.collection(bankId).doc('admin').collection('bank_accounts').get();
        const accounts = [];
        snapshot.forEach(doc => {
            const data = doc.data() || {};
            accounts.push({
                id: data.id || doc.id,
                bankName: data.bankName || '',
                accountNumber: data.accountNumber || '',
                ifsc: data.ifsc || '',
                branchName: data.branchName || '',
            });
        });
        return accounts;
    }
}

module.exports = new UtilsService();
