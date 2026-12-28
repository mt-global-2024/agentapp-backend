const admin = require("firebase-admin");
const db = admin.firestore();
const { getSystemDate, getISTISOString, getISTTransactionPrefix } = require('../../routes/helper/dateHelper');
const { formatIteratorId, getNextIteratorValue, buildSavingsAccountNumber } = require('../../utils/iteratorHelper');

class DepositService {
    async getAccountTypes(bankId) {
        const accountTypesSnap = await db.collection(bankId).doc('accounts').listCollections();
        const accountTypes = accountTypesSnap.map(coll => coll.id);
        return accountTypes.filter(type => type !== 'loan' && type !== 'group-loan');
    }

    async getAllAccounts(bankId, type) {
        const accountRef = db.collection(bankId).doc('accounts').collection(type);
        const accountSnapshot = await accountRef.get();
        let accounts = [];

        accountSnapshot.forEach(doc => {
            const data = doc.data();
            if (!data.closed) {
                accounts.push({
                    accountNumber: String(doc.id),
                    accountType: String(data.accountType || type || ""),
                    applicants: Array.isArray(data.applicants) ? data.applicants.join(', ') : "",
                    balance: Number(data.balance || 0),
                    openingDate: String(data.openingDate || ""),
                    schemeName: String(data.planDetails?.schemeName || data.schemeName || 'Savings'),
                    status: String(data.status || 'Active'),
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

    async getAccountsDetails(bankId, type, accountNumber) {
        const transactions = [];
        const accountRef = db.collection(bankId).doc('accounts').collection(type).doc(accountNumber);
        const accountSnapshot = await accountRef.get();
        
        if (!accountSnapshot.exists) {
            return null;
        }

        const accountTransactions = await db.collection(bankId).doc('accounts').collection(type).doc(accountNumber).collection('transaction').get();
        accountTransactions.forEach(doc => {
            const txData = doc.data();
            const rawCreatedAt = txData.createdAt || txData.timestamp || '';
            const createdAtStr = rawCreatedAt && typeof rawCreatedAt.toDate === 'function'
                ? rawCreatedAt.toDate().toISOString()
                : String(rawCreatedAt || '');
            transactions.push({
                date: String(txData.transactionDate || txData.entryDate || txData.date || createdAtStr || ''),
                createdAt: createdAtStr,
                amount: Number(txData.amount || 0),
                updatedBalance: Number(txData.balance || 0) + (txData.type === 'credit' ? 1 : -1) * Number(txData.amount || 0),
                description: String(txData.narration || txData.description || ''),
                type: String(txData.type || ''),
                method: String(txData.method || ''),
                status: String(txData.status || 'authorized'),
                transactionId: String(doc.id),
            });
        });
        transactions.sort((a, b) => String(b.date || b.transactionId).localeCompare(String(a.date || a.transactionId)));

        const accData = accountSnapshot.data();
        const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accData.applicants[0]).get();
        const kycData = kycInfo.exists ? kycInfo.data() : {};
        const planDetails = accData.planDetails || {};

        return {
            accountNumber: String(accountSnapshot.id),
            accountType: String(accData.accountType || type || ""),
            applicants: Array.isArray(accData.applicants) ? accData.applicants.join(', ') : "",
            schemeName: planDetails.schemeName || accData.schemeName || 'Savings',
            interestRate: Number(planDetails.annualInterestRate || accData.annualInterestRate || 0),
            balance: Number(accData.balance || 0),
            openingDate: String(accData.openingDate || ""),
            nextInterestDate: String(accData.nextInterestDate || "-"),
            status: String(accData.status || 'Active'),
            name: kycData.name || '-',
            fatherName: kycData.guardian || '-',
            dob: String(kycData.dob || '-'),
            email: kycData.email || '-',
            phone: `${kycData.phone || '-'}`,
            address: kycData.address || '-',
            uuid: kycData.uuid || '',
            transactions: transactions,
        };
    }

    async getActiveDeposit(bankId, employeeId) {
        const activeDeposits = [];
        const accountTypes = ['recurring-deposit'];

        for (const accountType of accountTypes) {
            const accountsRef = db.collection(bankId).doc('accounts').collection(accountType);
            let query = accountsRef;
            if (employeeId) {
                query = query.where('associatedEmployee', '==', employeeId);
            }
            const accountsSnapshot = await query.get();

            const filteredDocs = accountsSnapshot.docs.filter(doc => {
                const data = doc.data();
                const status = String(data.status || '').toLowerCase();
                return status === 'active' || (data.closed === false && !data.status);
            });

            const deposits = await Promise.all(filteredDocs.map(async (doc) => {
                const data = doc.data();
                let memberName = data.name || data.memberName || null;
                let memberPhone = data.phone || data.mobile || data.whatsAppNumber || null;

                if ((!memberName || !memberPhone || memberName === 'N/A' || memberPhone === 'N/A') && data.applicants && data.applicants.length > 0) {
                    const memberId = data.applicants[0];
                    try {
                        const kycDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(memberId).get();
                        if (kycDoc.exists) {
                            const kycData = kycDoc.data();
                            if (!memberName || memberName === 'N/A') memberName = kycData.name || null;
                            if (!memberPhone || memberPhone === 'N/A') memberPhone = kycData.phone || kycData.mobile || kycData.whatsAppNumber || null;
                        }
                    } catch (err) {
                        console.error('Error fetching KYC data for deposit account:', err);
                    }
                }

                return {
                    id: doc.id,
                    accountType,
                    accountNumber: data.accountNumber || data.account || doc.id,
                    balance: data.balance || 0,
                    openingDate: data.openingDate || null,
                    name: memberName,
                    phone: memberPhone,
                    maturityDate: data.maturityDate || null,
                    maturityAmount: data.maturityAmount || 0,
                    penaltyPending: data.penaltyPending || 0,
                    installmentAmount: data.installmentAmount || data.amount || data.openingAmount || 0,
                    termPeriod: data.termPeriod || data.tenureMonths || (data.planDetails ? data.planDetails.tenureValue : 0),
                    pendingPrincipal: data.pendingPrincipal != null ? data.pendingPrincipal : null,
                    planDetails: data.planDetails ? { schemeName: data.planDetails.schemeName || null } : null
                };
            }));

            activeDeposits.push(...deposits);
        }

        return activeDeposits;
    }

    async getAccountForDropdown(bankId, accountType, searchKeyword, uid) {
        console.log(`🔎 [getAccountForDropdown] called with bankId: ${bankId}, accountType: ${accountType}, searchKeyword: ${searchKeyword}, uid: ${uid}`);
        
        const accountDoc = await db.collection(bankId).doc('accounts').collection(accountType).doc(searchKeyword).get();
        
        if (!accountDoc.exists) {
            console.log(`🔎 [getAccountForDropdown] Account ${searchKeyword} not found directly.`);
            return [];
        }

        const data = accountDoc.data();

        // Ensure the agent owns this account
        if (data.associatedEmployee !== uid) {
            console.log(`🔎 [getAccountForDropdown] Account ${searchKeyword} belongs to ${data.associatedEmployee}, not ${uid}. Access denied.`);
            return [];
        }

        let memberName = data.name || data.memberName || null;
        if ((!memberName || memberName === 'N/A') && data.applicants && data.applicants.length > 0) {
            const memberId = data.applicants[0];
            const kycDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(memberId).get();
            if (kycDoc.exists) {
                memberName = kycDoc.data().name || null;
            }
        }

        const balance = Number(data.balance || 0);
        const installmentAmount = data.installmentAmount || data.amount || data.openingAmount || 0;
        const termPeriod = data.termPeriod || data.tenureMonths || (data.planDetails ? data.planDetails.tenureValue : 0);
        const completedInstallments = installmentAmount > 0 ? Math.floor(balance / installmentAmount) : 0;

        const applicableAccount = {
            name: memberName || 'Unknown',
            accountNumber: String(data.accountNumber || data.account || accountDoc.id),
            progress: `${completedInstallments}/${termPeriod}`,
            installmentAmount: installmentAmount,
            pendingPrincipal: data.pendingPrincipal != null ? data.pendingPrincipal : ((installmentAmount * termPeriod) - balance),
            demand: data.penaltyPending || 0,
        };

        console.log(`🔎 [getAccountForDropdown] Returning exactly 1 account: `, [applicableAccount]);
        return [applicableAccount];
    }

    async checkMemberSavings(bankId, memberId) {
        const existingSnap = await db.collection(bankId).doc("accounts").collection("savings")
            .where("applicants", "array-contains", memberId)
            .where("closed", "==", false)
            .get();
        if (!existingSnap.empty) {
            return { exists: true, accountNumber: existingSnap.docs[0].id };
        }
        return { exists: false };
    }

    async createDepositAccount(bankId, reqBody, userEmail) {
        const {
            memberId,
            accountType,
            depositAmount = 0,
            openingFees = 0,
            openingDate,
            schemeName,
            schemeCode,
            memberName,
        } = reqBody;

        const systemDate = getSystemDate();
        let createdAccountNumber = '';

        if (accountType === "savings") {
            const existing = await this.checkMemberSavings(bankId, memberId);
            if (existing.exists) {
                throw new Error(`Member (${memberId}) already has an active savings account (${existing.accountNumber}).`);
            }
        }

        const mainBranchRef = db.collection("admin").doc("organization").collection("banks").doc(bankId);
        const mainBranchInfo = await mainBranchRef.get();
        const planBankId = (mainBranchInfo.exists && mainBranchInfo.data()?.mainBranchId) || bankId;
        const planDocName = accountType === "savings" ? "savings" : "deposit";

        await db.runTransaction(async (t) => {
            const { glCode, glHead } = this._accountGlCode(accountType, "", false);

            const typeIdentifier = accountType === "savings" ? "savings" : "deposit";
            const iteratorRef = db.collection(bankId).doc("admin").collection("iterator").doc(typeIdentifier);
            const piRef = db.collection(bankId).doc("admin").collection("transIterator").doc(systemDate);
            const kycRef = db.collection(bankId).doc("kyc").collection("member-kyc").doc(memberId);
            const planDocRef = db.collection(planBankId).doc("admin").collection("service-plan").doc(planDocName);

            const [iteratorInfo, piInfo, kycInfo, planDoc] = await Promise.all([
                t.get(iteratorRef),
                t.get(piRef),
                t.get(kycRef),
                t.get(planDocRef),
            ]);

            if (!iteratorInfo.exists) throw new Error("Iterator document not found.");
            if (!kycInfo.exists) throw new Error("Member KYC not found.");
            if (!planDoc.exists) throw new Error("Service plan document not found.");

            const iteratorData = iteratorInfo.data();
            const accountNumber = accountType === "savings"
                ? buildSavingsAccountNumber(iteratorData, memberId)
                : formatIteratorId(iteratorData);
            createdAccountNumber = accountNumber;
            const transactionId = piInfo.exists ? parseInt(piInfo.data().value) + 1 : getISTTransactionPrefix() + 1;

            const selectedPlan = planDoc.data()[schemeCode];
            if (!selectedPlan) throw new Error(`Plan "${schemeCode}" not found.`);

            const accountRef = db.collection(bankId).doc("accounts").collection(accountType).doc(accountNumber);
            if (accountType === "savings") {
                const existingDoc = await t.get(accountRef);
                if (existingDoc.exists) {
                    throw new Error(`Savings account (${accountNumber}) already exists for member ${memberId}.`);
                }
                await t.update(iteratorRef, { isUsed: true });
            } else {
                await t.update(iteratorRef, {
                    value: getNextIteratorValue(iteratorData, (parseInt(iteratorData.value, 10) || 1) + 1),
                    isUsed: true
                });
            }
            await t.set(piRef, { value: transactionId });

            const isSavings = accountType === "savings";
            const numericDeposit = Number(depositAmount || 0);
            const numericOpeningFees = Number(openingFees || 0);

            const baseAccountData = {
                account: accountNumber,
                balance: isSavings ? 0 : numericDeposit,
                accountType,
                openingDate,
                openingAmount: isSavings ? 0 : numericOpeningFees,
                openingFees: isSavings ? 0 : numericOpeningFees,
                applicants: [memberId],
                memberNo: memberId,
                cif: memberId,
                memberId: memberId,
                modeOfOperation: 'single',
                associatedEmployee: kycInfo.data().associatedEmployee || null,
                planDetails: selectedPlan,
                status: 'Active',
                closed: false,
                createdAt: getISTISOString(),
                updatedAt: getISTISOString(),
                author: userEmail || "mobile-app",
            };

            if (isSavings) {
                const frequency = String(selectedPlan.interestPayout || selectedPlan.payoutFrequency || 'quarterly').toLowerCase();
                let intervalMonths = 3;
                if (frequency === 'monthly') intervalMonths = 1;
                else if (frequency === 'half-yearly' || frequency === 'halfyearly') intervalMonths = 6;
                else if (frequency === 'yearly' || frequency === 'annual') intervalMonths = 12;

                let nextDateStr = openingDate;
                if (openingDate && openingDate.includes('-')) {
                    const [y, m, d] = openingDate.split('-').map(Number);
                    const initNextDate = new Date(y, m - 1, d);
                    initNextDate.setMonth(initNextDate.getMonth() + intervalMonths);
                    nextDateStr = `${initNextDate.getFullYear()}-${String(initNextDate.getMonth() + 1).padStart(2, '0')}-${String(initNextDate.getDate()).padStart(2, '0')}`;
                }
                baseAccountData.lastInterestDate = openingDate;
                baseAccountData.nextInterestDate = nextDateStr;
                baseAccountData.totalInterestEarned = 0;
            }

            t.set(accountRef, baseAccountData);

            if (!isSavings && numericDeposit > 0) {
                const transactionRef = db.collection(bankId).doc("pi").collection("deposit").doc(`${transactionId}.1`);
                t.set(transactionRef, {
                    transactionId: transactionId.toString(),
                    account: accountNumber,
                    accountType,
                    transactionType: "deposit",
                    transactionDate: openingDate,
                    name: memberName,
                    amount: depositAmount,
                    glCode,
                    glHead,
                    narration: "Account Opening",
                    method: "cash",
                    type: "credit",
                    createdAt: getISTISOString(),
                    updatedAt: getISTISOString(),
                    autoAuthorize: [{ type: "voucher", id: `${transactionId}.2` }],
                });
            }

            if (parseFloat(openingFees) > 0) {
                const feeTransactionRef = db.collection(bankId).doc("pi").collection("voucher").doc(`${transactionId}.2`);
                t.set(feeTransactionRef, {
                    transactionId: transactionId.toString(),
                    accountNumber,
                    transactionType: "voucher",
                    transactionDate: openingDate,
                    name: memberName,
                    amount: parseFloat(openingFees),
                    glCode: "57905",
                    glHead: "PROCESSING FEE",
                    narration: `${accountType} opening for A/C ${accountNumber}`,
                    method: "cash",
                    type: "credit",
                    author: userEmail || "mobile-app",
                });
            }
        });

        return createdAccountNumber;
    }

    async getDepositPlans(bankIdSelf, accountType) {
        const plans = [];
        const planType = accountType === 'savings' ? 'savings' : 'deposit';

        const mainBranchRef = db.collection('admin').doc('organization').collection('banks').doc(bankIdSelf);
        const mainBranchInfo = await mainBranchRef.get();
        const bankId = mainBranchInfo.data().mainBranchId || bankIdSelf;

        const planRef = db.collection(bankId).doc('admin').collection('service-plan').doc(planType);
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

    async getAccountsDetailsForTransaction(bankId, type, accountNumber) {
        const accountRef = db.collection(bankId).doc('accounts').collection(type).doc(accountNumber);
        const accountSnapshot = await accountRef.get();
        
        if (!accountSnapshot.exists) {
            return null;
        }

        const kycInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accountSnapshot.data().applicants[0]).get();
        
        return {
            accountNumber: String(accountSnapshot.id),
            accountType: String(accountSnapshot.data().accountType || type || ""),
            applicants: Array.isArray(accountSnapshot.data().applicants) ? accountSnapshot.data().applicants.join(', ') : "",
            balance: Number(accountSnapshot.data().balance || 0),
            name: kycInfo.exists ? kycInfo.data().name : "",
            phone: kycInfo.exists ? `${kycInfo.data().phone}` : "",
            uuid: kycInfo.exists ? kycInfo.data().uuid : "",
        };
    }

    async submitSavingsTransaction(bankId, reqBody) {
        const { accountNumber, type, amount, narration, method, bankAccountId, bankName, bankAccountNumber, uid } = reqBody;
        const transDate = getSystemDate();
        const numericAmount = parseFloat(amount);

        if (!accountNumber || !['credit', 'debit'].includes(type) || isNaN(numericAmount) || numericAmount <= 0) {
            throw new Error('Valid accountNumber, type (credit/debit), and positive amount are required.');
        }

        const accountRef = db.collection(bankId).doc('accounts').collection('savings').doc(accountNumber);
        const accountInfo = await accountRef.get();
        if (!accountInfo.exists) throw new Error('Savings account not found.');

        const accountData = accountInfo.data();
        if (type === 'debit' && numericAmount > parseFloat(accountData.balance || 0)) {
            throw new Error(`Insufficient balance! Available: ₹${parseFloat(accountData.balance || 0).toFixed(2)}`);
        }

        const mainApplicantId = accountData.applicants?.[0] || accountData.memberNo || accountData.cif || accountData.memberId || '';
        let memberName = accountData.name || accountData.memberName || 'Member';
        if (mainApplicantId) {
            const kycDoc = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(mainApplicantId).get();
            if (kycDoc.exists && kycDoc.data().name) memberName = kycDoc.data().name;
        }

        const prefix = getISTTransactionPrefix();
        const lastIdRef = db.collection(bankId).doc('metadata').collection('transaction-ids').doc('savings-' + prefix);

        let nextId = '';
        await db.runTransaction(async (t) => {
            const lastIdDoc = await t.get(lastIdRef);
            const counter = (lastIdDoc.exists ? lastIdDoc.data().value : 0) + 1;
            nextId = String(prefix) + String(counter);

            const transactionData = {
                id: nextId,
                transactionDate: transDate,
                name: memberName,
                type,
                transactionType: 'Savings',
                amount: numericAmount,
                narration: narration || (type === 'credit' ? 'Savings Deposit' : 'Savings Withdrawal'),
                status: 'pending',
                createdBy: uid || 'mobile-app',
                createdAt: getISTISOString(),
                updatedAt: getISTISOString(),
                account: accountNumber,
                accountType: 'savings',
                method: (method || 'cash').toLowerCase(),
                bankBalance: (method || '').toLowerCase() === 'bank',
                ...((method || '').toLowerCase() === 'bank' && bankAccountId
                    ? {
                        bankAccountId: String(bankAccountId),
                        bankName: String(bankName || ''),
                        bankAccountNumber: String(bankAccountNumber || ''),
                    }
                    : {}),
            };

            const transactionRef = accountRef.collection('transaction').doc(nextId);
            t.set(transactionRef, transactionData);
            t.set(lastIdRef, { value: counter });
        });

        return nextId;
    }

    async createTransaction(bankId, reqBody) {
        const { accountType: type, accountNumber, amount, description, method: methodParam, uid, gpsLocation } = reqBody;
        const date = getSystemDate();

        let method = 'cash';
        if (methodParam === 'online') {
            method = reqBody.onlineType || 'online';
        } else if (methodParam === 'cash') {
            method = 'cash';
        }

        return await db.runTransaction(async (t) => {
            const accountRef = db.collection(bankId).doc('accounts').collection(type).doc(accountNumber);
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
            const transRef = db.collection(bankId).doc('app-transaction').collection('deposit').doc(transactionId.toString());
            
            t.set(transRef, {
                transactionId: transactionId.toString(),
                accountNumber: String(accountSnapshot.id),
                accountType: String(accountSnapshot.data().accountType || type || ""),
                name: kycInfo.exists ? kycInfo.data().name : "",
                phone: kycInfo.exists ? `${kycInfo.data().phone}` : "",
                amount: Number(amount),
                description: description,
                method,
                date: date,
                createdAt: getISTISOString(),
                type: 'credit',
                createdBy: uid,
                gpsLocation: gpsLocation || null,
            });

            return transactionId.toString();
        });
    }




    async getAllDepositTransactions(bankId, uid) {
        const transactions = [];
        const depositSnapshot = await db
            .collection(bankId)
            .doc('app-transaction')
            .collection("deposit")
            .get();

        if (depositSnapshot.empty) {
            return [];
        }

        depositSnapshot.forEach(doc => {
            const data = doc.data();
            transactions.push({
                name: data.name,
                type: data.type,
                accountNumber: String(data.accountNumber),
                accountType: String(data.accountType),
                amount: Number(data.amount),
                author: data.author,
                phone: data.phone,
                method: data.method,
                narration: data.description,
                transactionDate: data.date.toString(),
                transactionId: String(doc.id),
                transactionType: data.transactionType,
                updatedAt: data.updatedAt,
                createdBy: uid,
                gpsLocation: (() => {
                    try {
                        return typeof data.gpsLocation === "string"
                            ? JSON.parse(data.gpsLocation)
                            : data.gpsLocation;
                    } catch {
                        return null;
                    }
                })()
            });
        });

        return transactions;
    }

    _accountGlCode(accountType, product, isOverdue) {
        let glCode = '00001';
        let glHead = 'GL MIS-MATCH';
        if (accountType === 'savings') {
            glCode = '14301';
            glHead = 'SAVINGS DEPOSIT(NON MEMBERS)';
        } else if (accountType === 'mFinance-savings') {
            glCode = '14307';
            glHead = 'M-FINANCE SAVINGS DEPOSIT';
        } else if (accountType === 'no-frill') {
            glCode = '14305';
            glHead = 'NO FRILL SAVINGS ( NON MEMBER)';
        } else if (accountType === 'thrift-fund') {
            glCode = '14306';
            glHead = 'THRIFT FUND SAVINGS ( NONMEMBER)';
        } else if (accountType === 'cash-certificate') {
            glCode = '22502';
            glHead = 'DEPOSIT CERTIFICATE(INDIVIDUAL MEMBERS)';
        } else if (accountType === 'fixed-deposit') {
            glCode = '14303';
            glHead = 'FIXED DEPOSIT(NON MEMBERS)';
        } else if (accountType === 'jlg') {
            glCode = '14401';
            glHead = 'SAVINGS DEPOSIT (JLG GROUPS)';
        } else if (accountType === 'mis-deposit') {
            glCode = '14399';
            glHead = 'MIS DEPOSIT(NON MEMBERS)';
        } else if (accountType === 'recurring-deposit') {
            glCode = '14302';
            glHead = 'RECURRING DEPOSIT(NON MEMBERS)';
        } else if (accountType === 'share-account') {
            glCode = '11200';
            glHead = 'A CLASS SHARE';
        } else if (accountType === 'shg-deposit') {
            glCode = '14201';
            glHead = 'SAVINGS DEPOSIT(SELF HELP GROUPS)';
        } else if (accountType === 'daily-savings') {
            glCode = '14205';
            glHead = 'HOME SAVINGS DEPOSIT';
        }
        return { glCode, glHead };
    }
}

module.exports = new DepositService();
