const admin = require("firebase-admin");
const db = admin.firestore();

class ReportService {
    async getLoanDueList(bankId, type) {
        const accountRef = db.collection(bankId).doc('accounts').collection(type);
        const accountSnapshot = await accountRef.where('closed', '==', false).get();
        let accounts = [];

        accountSnapshot.forEach(doc => {
            const data = doc.data();
            const emiFrequency = data.planDetails?.emiMode;
            let emiReceivable;
            const dateDifference = Math.floor((new Date().getTime() - new Date(data.disbursementDate)) / (1000 * 60 * 60 * 24));
            
            if (emiFrequency === 'daily') {
                emiReceivable = dateDifference;
            } else if (emiFrequency === 'weekly') {
                emiReceivable = Math.floor(dateDifference / 7);
            } else if (emiFrequency === 'fortnightly') {
                emiReceivable = Math.floor(dateDifference / 14);
            } else if (emiFrequency === 'monthly') {
                emiReceivable = Math.floor(dateDifference / 30);
            } else if (emiFrequency === 'quarterly') {
                emiReceivable = Math.floor(dateDifference / 90);
            } else {
                emiReceivable = dateDifference;
            }
            const emiDue = emiReceivable - data.paidEMI;

            if (emiDue > 0) {
                accounts.push({
                    accountNumber: String(doc.id),
                    accountType: String(data.accountType || type || ""),
                    applicants: Array.isArray(data.applicants) ? data.applicants.join(', ') : "",
                    loanAmount: Number(data.disbursement || 0),
                    disbursementDate: String(data.disbursementDate || ""),
                    totalEMI: Number(data.totalEMI || 0),
                    paidEMI: Number(data.paidEMI || 0),
                    dueEMI: Number(emiDue || 0),
                    dueAmount: Number(emiDue * data.emiAmount || 0),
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

    async getAllLoanTransactions(bankId, uid) {
        const userDoc = await db.collection(bankId).doc("admin").collection("users").doc(uid).get();
        if (!userDoc.exists) {
            throw new Error("User profile not found.");
        }
        const userEmail = userDoc.data().email;

        const allLoanTransactions = [];

        const pendingSnapshot = await db.collection(bankId)
            .doc("app-transaction")
            .collection("loan")
            .where('createdBy', '==', uid)
            .get();

        pendingSnapshot.forEach(doc => {
            const data = doc.data();
            allLoanTransactions.push({
                name: data.name,
                accountNumber: String(data.account || data.accountNumber),
                amount: Number(data.amount),
                date: data.createdAt || data.date,
                description: data.description || "Loan Repayment",
                method: data.method || "cash",
                transId: data.transactionId || String(doc.id),
                status: "Pending",
                type: "credit",
                accountType: 'Loan',
            });
        });

        const loanTypes = ['loan'];
        const accountDataList = [];

        for (const type of loanTypes) {
            const accountsSnapshot = await db.collection(bankId)
                .doc("accounts")
                .collection(type)
                .get();

            accountsSnapshot.forEach(doc => {
                accountDataList.push({ id: doc.id, type, ...doc.data() });
            });
        }

        const transactionQueries = accountDataList.map(account => 
            db.collection(bankId)
                .doc("accounts")
                .collection(account.type)
                .doc(account.id)
                .collection("transaction")
                .get()
        );

        const transactionSnapshots = await Promise.all(transactionQueries);

        transactionSnapshots.forEach((snapshot, index) => {
            const acNo = accountDataList[index].id;
            snapshot.forEach(doc => {
                const data = doc.data();
                const creator = String(data.createdBy || "").toLowerCase();
                const targetEmail = userEmail.toLowerCase();
                
                if (creator === targetEmail || data.createdBy === uid) {
                    allLoanTransactions.push({
                        name: data.name || "Member",
                        accountNumber: acNo,
                        amount: Number(data.amount),
                        date: data.createdAt || data.entryDate || data.date,
                        description: data.rejectionReason || data.narration || data.description || "Loan Repayment",
                        method: data.method || "cash",
                        transId: data.transactionId || String(doc.id),
                        status: data.status === 'rejected' ? "REJECTED" : (data.status || "Approved"),
                        type: data.type || "credit",
                        accountType: 'Loan',
                    });
                }
            });
        });

        allLoanTransactions.sort((a, b) => new Date(b.date) - new Date(a.date));
        return allLoanTransactions;
    }

    async getAllGroupLoanTransactions(bankId, uid) {
        const userDoc = await db.collection(bankId).doc("admin").collection("users").doc(uid).get();
        if (!userDoc.exists) {
            throw new Error("User profile not found.");
        }
        const userEmail = userDoc.data().email;

        const allGroupLoanTransactions = [];

        const accountDataList = [];
        const memberNameByAccount = {};
        const accountsSnapshot = await db.collection(bankId)
            .doc("accounts")
            .collection('group-loan')
            .get();

        accountsSnapshot.forEach(doc => {
            const acc = { id: doc.id, ...doc.data() };
            accountDataList.push(acc);
            const members = Array.isArray(acc.memberData) ? acc.memberData : [];
            const first = members.find(m => m.isGroupHead) || members[0];
            if (first && (first.name || first.memberName)) {
                memberNameByAccount[doc.id] = String(first.name || first.memberName);
            }
        });

        const pendingSnapshot = await db.collection(bankId)
            .doc("app-transaction")
            .collection("group-loan")
            .where('createdBy', '==', uid)
            .get();

        pendingSnapshot.forEach(doc => {
            const data = doc.data();
            const acNo = String(data.account || data.accountNumber);
            allGroupLoanTransactions.push({
                name: memberNameByAccount[acNo] || data.name || "Member",
                accountNumber: acNo,
                amount: Number(data.amount),
                date: data.createdAt || data.date,
                description: data.description || "Group Loan Repayment",
                method: data.method || "cash",
                transId: data.transactionId || String(doc.id),
                status: "Pending",
                type: "credit",
                accountType: 'Group Loan',
            });
        });

        const transactionQueries = accountDataList.map(account => 
            db.collection(bankId)
                .doc("accounts")
                .collection('group-loan')
                .doc(account.id)
                .collection("transaction")
                .get()
        );

        const transactionSnapshots = await Promise.all(transactionQueries);

        transactionSnapshots.forEach((snapshot, index) => {
            const acNo = accountDataList[index].id;
            snapshot.forEach(doc => {
                const data = doc.data();
                const creator = String(data.createdBy || "").toLowerCase();
                const targetEmail = userEmail.toLowerCase();
                
                if (creator === targetEmail || data.createdBy === uid) {
                    allGroupLoanTransactions.push({
                        name: memberNameByAccount[acNo] || data.name || "Member",
                        accountNumber: acNo,
                        amount: Number(data.amount),
                        date: data.createdAt || data.entryDate || data.date,
                        description: data.rejectionReason || data.narration || data.description || "Group Loan Repayment",
                        method: data.method || "cash",
                        transId: data.transactionId || String(doc.id),
                        status: data.status === 'rejected' ? "REJECTED" : (data.status || "Approved"),
                        type: data.type || "credit",
                        accountType: 'Group Loan',
                    });
                }
            });
        });

        allGroupLoanTransactions.sort((a, b) => new Date(b.date) - new Date(a.date));
        return allGroupLoanTransactions;
    }

    async getAllDepositTransactions(bankId, uid) {
        const userDoc = await db.collection(bankId).doc('admin').collection('users').doc(uid).get();
        const userEmail = (userDoc.exists && userDoc.data().userEmail) ? userDoc.data().userEmail : "";

        const allDepositTransactions = [];

        const pendingSnapshot = await db.collection(bankId)
            .doc("app-transaction")
            .collection("deposit")
            .where('createdBy', '==', uid)
            .get();
        
        pendingSnapshot.forEach(doc => {
            const data = doc.data();
            allDepositTransactions.push({
                name: data.name || "Member",
                accountNumber: data.accountNumber || data.account || "N/A",
                amount: Number(data.amount || 0),
                date: data.createdAt || data.date || data.entryDate || "",
                description: data.description || data.narration || "Deposit",
                method: data.method || "cash",
                transId: data.transactionId || String(doc.id),
                status: data.status || "Pending",
                type: data.type || "credit",
            });
        });

        const accountsDocRef = db.collection(bankId).doc('accounts');
        const collections = await accountsDocRef.listCollections();
        const excludedCollections = ['loan', 'group-loan'];
        const depositTypes = collections
            .map(col => col.id)
            .filter(id => !excludedCollections.includes(id));

        const accountDataList = [];
        for (const type of depositTypes) {
            const accountsSnapshot = await db.collection(bankId)
                .doc("accounts")
                .collection(type)
                .get();

            accountsSnapshot.forEach(doc => {
                accountDataList.push({ id: doc.id, type, ...doc.data() });
            });
        }

        const transactionQueries = accountDataList.map(account => 
            db.collection(bankId)
                .doc("accounts")
                .collection(account.type)
                .doc(account.id)
                .collection("transaction")
                .get()
        );

        const transactionSnapshots = await Promise.all(transactionQueries);

        transactionSnapshots.forEach((snapshot, index) => {
            const acNo = accountDataList[index].id;
            snapshot.forEach(doc => {
                const data = doc.data();
                const creator = String(data.createdBy || "").toLowerCase();
                const targetEmail = userEmail.toLowerCase();
                
                if (creator === targetEmail || data.createdBy === uid) {
                    allDepositTransactions.push({
                        name: data.name || "Member",
                        accountNumber: acNo,
                        amount: Number(data.amount),
                        date: data.createdAt || data.entryDate || data.date,
                        description: data.rejectionReason || data.narration || data.description || "Deposit",
                        method: data.method || "cash",
                        transId: data.transactionId || String(doc.id),
                        status: data.status === 'rejected' ? "REJECTED" : (data.status || "Approved"),
                        type: data.type || "credit",
                    });
                }
            });
        });

        allDepositTransactions.sort((a, b) => new Date(b.date) - new Date(a.date));
        return allDepositTransactions;
    }

    async getRecentTransactions(bankId, uid) {
        const loanTransSnapshot = await db.collection(bankId)
            .doc("app-transaction")
            .collection("loan")
            .where('createdBy', '==', uid)
            .get();

        const groupLoanTransSnapshot = await db.collection(bankId)
            .doc("app-transaction")
            .collection("group-loan")
            .where('createdBy', '==', uid)
            .get();

        const groupAccNumbers = new Set();
        groupLoanTransSnapshot.forEach(doc => {
            const d = doc.data();
            const ac = String(d.account || d.accountNumber || '');
            if (ac) groupAccNumbers.add(ac);
        });
        const recentGroupMemberMap = {};
        await Promise.all(Array.from(groupAccNumbers).map(async (ac) => {
            const snap = await db.collection(bankId).doc("accounts").collection("group-loan").doc(ac).get();
            if (snap.exists) {
                const members = Array.isArray(snap.data().memberData) ? snap.data().memberData : [];
                const first = members.find(m => m.isGroupHead) || members[0];
                if (first && (first.name || first.memberName)) {
                    recentGroupMemberMap[ac] = String(first.name || first.memberName);
                }
            }
        }));

        let tempLoans = [];
        const processLoanData = (doc, defaultType) => {
            const data = doc.data();
            const transactionId = data.transactionId || String(doc.id);
            const acNo = data.account || data.accountNumber || "";
            if (!tempLoans.some(t => t.transactionId === transactionId)) {
                tempLoans.push({
                    name: defaultType === 'Group Loan'
                        ? (recentGroupMemberMap[acNo] || data.name)
                        : data.name,
                    transactionId: transactionId,
                    createdAt: data.createdAt || data.date || "",
                    account: acNo,
                    accountType: data.accountType === 'group-loan' ? 'Group Loan' : defaultType,
                    amount: Number(data.amount || 0),
                    status: "Pending",
                });
            }
        };

        loanTransSnapshot.forEach(doc => processLoanData(doc, 'Loan'));
        groupLoanTransSnapshot.forEach(doc => processLoanData(doc, 'Group Loan'));

        tempLoans.sort((a, b) => {
            const dateA = new Date(a.createdAt).getTime();
            const dateB = new Date(b.createdAt).getTime();
            if (dateA !== dateB && !isNaN(dateA) && !isNaN(dateB)) {
                return dateB - dateA;
            }
            return String(b.transactionId).localeCompare(String(a.transactionId));
        });
        const loanTransactions = tempLoans.slice(0, 5);

        const depositTransSnapshot = await db.collection(bankId)
            .doc("app-transaction")
            .collection("deposit")
            .where('createdBy', '==', uid)
            .get();

        let tempDeposits = [];
        depositTransSnapshot.forEach(doc => {
            const data = doc.data();
            const transactionId = data.transactionId || String(doc.id);
            if (!tempDeposits.some(t => t.transactionId === transactionId)) {
                tempDeposits.push({
                    name: data.name,
                    transactionId: transactionId,
                    createdAt: data.createdAt || data.date || "",
                    account: data.account || data.accountNumber || "",
                    accountType: "Deposit",
                    amount: Number(data.amount || 0),
                    status: "Pending",
                });
            }
        });

        tempDeposits.sort((a, b) => {
            const dateA = new Date(a.createdAt).getTime();
            const dateB = new Date(b.createdAt).getTime();
            if (dateA !== dateB && !isNaN(dateA) && !isNaN(dateB)) {
                return dateB - dateA;
            }
            return String(b.transactionId).localeCompare(String(a.transactionId));
        });
        const depositTransactions = tempDeposits.slice(0, 5);

        return { loanTransactions, depositTransactions };
    }
}

module.exports = new ReportService();
