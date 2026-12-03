const admin = require("firebase-admin");
const {internalUser} = require("./config_const");
const generateTransId = require('../../functions/generateTransId');
const determineAccountGL = require("../../functions/accountGL");
const determineInterestGL = require("../../functions/interestGL");
const db = admin.firestore();

module.exports = app => {
    app.post('/loan/get-account-statement', async function (req, res){
        const transactions = [];

        if (req.body.passbook && req.body.email){
            try {
                const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
                if (!agentMapping.exists){
                    return res.send({message: "You don't have access to this application"});
                }
                const bankId = agentMapping.data().bankId;
                const passbook = req.body.passbook;
                const accountStr = '000000000000000';
                const account = `6${accountStr.slice(0, (11 - passbook.length))}${passbook}`;
                const getAccountInfo = await db.collection(bankId).doc('accounts').collection('non-farm-loan').doc(account).get();
                if (!getAccountInfo.exists){
                    res.send({message: 'Invalid Passbook Number'});
                }else {
                    const accountInfo = getAccountInfo.data();
                    const getReferrerInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.referrer).get();
                    const totalRepayment = parseFloat(accountInfo.installmentAmount) * parseInt(accountInfo.termPeriod) - parseInt(accountInfo.extraAmount || 0);

                    if (getReferrerInfo.data().email === req.body.email || internalUser.includes(req.body.email)){
                        const getCifInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.applicants[0]).get();
                        const groupInfo = await db.collection(bankId).doc('kyc').collection('mFinance-group').doc(getCifInfo.data().group || '100000').get();
                        const getTransactions = await db.collection(bankId).doc('accounts').collection('non-farm-loan').doc(account).collection('transactions').orderBy('entryDate').get();
                        getTransactions.forEach(function (trans){
                            transactions.push({
                                id: trans.id,
                                date: new Date(trans.data().entryDate).toLocaleDateString('en-IN') || '',
                                narration: trans.data().narration || `Repayment Installment ${trans.data().installment}`,
                                amount: `${trans.data().type === 'debit' ? '+' : '-'} ${parseFloat(trans.data().amount).toFixed(2)}`,
                                balance: (totalRepayment - parseInt(trans.data().installment || 0) * parseFloat(accountInfo.installmentAmount) - (parseFloat(accountInfo.installmentAmount) === parseInt(accountInfo.termPeriod) ? parseInt(accountInfo.extraAmount) : 0)).toFixed(2),
                            });
                        });
                        res.send({
                            message: 'success',
                            account: account.toString(),
                            paidInstallment: accountInfo.installment.toString(),
                            name: getCifInfo.data().name,
                            group: groupInfo.data().name,
                            passbook: accountInfo.passbook.toString(),
                            installment: parseFloat(accountInfo.installmentAmount).toFixed(2),
                            balance: parseFloat(accountInfo.disbursement).toFixed(2),
                            term: `${accountInfo.termPeriod} Week`,
                            transactions: transactions,
                            uuid: getCifInfo.data().uuid || '#'
                        });
                    }else {
                        res.send({message: "This account is associated with another Agent"});
                    }
                }
            } catch (e) {
                res.send({message: 'request rejected'});
                console.log('Transaction failure:', e);
            }
        }else {
            res.send({message: 'bad request'});
        }
    });

    app.post('/loan/get-all-account-list', async function (req, res){
        const loanAccounts = [];
        const accounts = [];


        if (req.body.email){
            let referrer = '';
            const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
            if (!agentMapping.exists){
                return res.send({message: "You don't have access to this application"});
            }
            const bankId = agentMapping.data().bankId;
            const getReferrerCollection = await db.collection(bankId).doc('kyc').collection('mFinance-cif').where('email', '==', req.body.email).get();
            getReferrerCollection.forEach(function (kyc){
                referrer = kyc.id
            });
            if (referrer || internalUser.includes(req.body.email)){
                if (internalUser.includes(req.body.email)){
                    const getAccount = await db.collection(bankId).doc('accounts').collection('non-farm-loan').get();
                    getAccount.forEach(function (account){
                        if (account.data().closed !== true){
                            loanAccounts.push({account: account.id, ...account.data()});
                        }
                    });
                }else {
                    const getAccount = await db.collection(bankId).doc('accounts').collection('non-farm-loan').where('referrer', '==', referrer).get();
                    getAccount.forEach(function (account){
                        if (account.data().closed !== true){
                            loanAccounts.push({account: account.id, ...account.data()});
                        }
                    });
                }

                for (let i = 0; i < loanAccounts.length; i++) {
                    const account = loanAccounts[i]
                    const cifInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(account.applicants[0]).get();
                    const groupInfo = await db.collection(bankId).doc('kyc').collection('mFinance-group').doc(cifInfo.data().group || '100000').get();

                    // Calculate Due Installment
                    const installmentDue = Math.round((new Date() - new Date(account.disbursementDate || account.openingDate)) / (3600 * 24 * 1000 * 7)) + 1 - parseInt(account.installment || 0);
                    const actualInstallmentDue = (installmentDue + parseInt(account.installment) > parseInt(account.termPeriod)) ? parseInt(account.termPeriod) - parseInt(account.installment) : installmentDue;

                    accounts.push({
                        name: cifInfo.data().name,
                        group: groupInfo.data().name,
                        account: account.account,
                        passbook: `${account.passbook || ''}`,
                        disbursement: parseFloat(account.disbursement).toFixed(2),
                        // installmentAmount: parseFloat(account.installmentAmount || 0).toFixed(2),
                        openingDate: new Date(account.disbursementDate || account.openingDate).toLocaleDateString('en-IN'),
                        termPeriod: `${account.termPeriod || ''}`,
                        installment: `${account.installment || ''}`,
                        installmentDue: `${actualInstallmentDue}`
                    });
                }
                if (accounts.length > 0){
                    res.send({message: 'success', details: accounts});
                }else {
                    res.send({message: 'No eligible Account found'});
                }
            }else {
                res.send({message: 'bad request'});
            }
        }else {
            res.send({message: 'bad request'});
        }
    });

    app.post('/loan/get-account-details', async function (req, res){
        if (req.body.passbook && req.body.email){
            try {
                const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
                if (!agentMapping.exists){
                    return res.send({message: "You don't have access to this application"});
                }
                const bankId = agentMapping.data().bankId;
                const passbook = req.body.passbook;
                const accountStr = '000000000000000';
                const account = `6${accountStr.slice(0, (11 - passbook.length))}${passbook}`;
                const getAccountInfo = await db.collection(bankId).doc('accounts').collection('non-farm-loan').doc(account).get();
                if (!getAccountInfo.exists){
                    return res.send({message: 'Invalid Passbook Number'});
                }else if (getAccountInfo.data().referrer !== agentMapping.data().cif){
                    return res.send({message: 'This account associated with another agent'});
                }else {
                    const accountInfo = getAccountInfo.data();
                    const getReferrerInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.referrer).get();

                    if (getReferrerInfo.data().email === req.body.email || internalUser.includes(req.body.email)){
                        const getCifInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.applicants[0]).get();
                        const groupInfo = await db.collection(bankId).doc('kyc').collection('mFinance-group').doc(getCifInfo.data().group || '100000').get();

                        // Calculate Due Installment
                        const installmentDue = Math.round((new Date() - new Date(accountInfo.disbursementDate || accountInfo.openingDate)) / (3600 * 24 * 1000 * 7)) + 1 - parseInt(accountInfo.installment || 0);
                        const actualInstallmentDue = (installmentDue + parseInt(accountInfo.installment) > parseInt(accountInfo.termPeriod)) ? parseInt(accountInfo.termPeriod) - parseInt(accountInfo.installment) : installmentDue;

                        res.send({
                            message: 'success',
                            account: account.toString(),
                            paidInstallment: accountInfo.installment,
                            installmentDueTillDate: actualInstallmentDue,
                            installmentDue: parseInt(accountInfo.termPeriod) - parseInt(accountInfo.installment),
                            name: getCifInfo.data().name,
                            group: groupInfo.data().name,
                            passbook: accountInfo.passbook.toString(),
                            installment: parseFloat(accountInfo.installmentAmount),
                            balance: parseFloat(accountInfo.disbursement),
                            term: `${accountInfo.termPeriod} Week`,
                            uuid: getCifInfo.data().uuid || '#'
                        });
                    }else {
                        res.send({message: "This account is associated with another Agent"});
                    }
                }
            } catch (e) {
                res.send({message: 'request rejected'});
                console.log('Transaction failure:', e);
            }
        }else {
            res.send({message: 'bad request'});
        }
    });

    app.post('/loan/pay-installment', async function (req, res){
        if (req.body.email && req.body.passbook && req.body.installment && req.body.uid){

            const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
            if (!agentMapping.exists){
                return res.send({message: "You don't have access to this application"});
            }
            const bankId = agentMapping.data().bankId;

            try {
                await db.runTransaction(async (t) => {
                    let transactionNumber;
                    const systemDate = req.body.openingDate || new Date().toISOString().slice(0, 10);
                    const passbook = req.body.passbook;
                    const accountStr = '000000000000000';
                    const account = `6${accountStr.slice(0, (11 - passbook.length))}${passbook}`;

                    const transIteratorRef = db.collection(bankId).doc('admin').collection('transIterator').doc(systemDate);
                    const getTransIterator = await t.get(transIteratorRef);
                    const transId = getTransIterator.data();
                    if (getTransIterator.exists){
                        transactionNumber = parseInt(transId.iterator) + 1;
                    }else {
                        transactionNumber = generateTransId() + 1;
                    }

                    const accountRef = db.collection(bankId).doc('accounts').collection('non-farm-loan').doc(account);
                    const accountInfo = await t.get(accountRef);
                    if (!accountInfo.exists){
                        return res.send({message: "Account doesn't exist"});
                    }else if (accountInfo.data().closed === true){
                        return res.send({message: "Account is already closed"});
                    }else if (req.body.uid !== agentMapping.data().uid || accountInfo.data().referrer !== agentMapping.data().cif){
                        return res.send({message: "Unauthorized: You don't have access to this account"});
                    }
                    const cifRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.data().applicants[0]);
                    const cifInfo = await t.get(cifRef);
                    const agentCifRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(agentMapping.data().cif);
                    const agentCifInfo = await t.get(agentCifRef);
                    const groupRef = db.collection(bankId).doc('kyc').collection('mFinance-group').doc(`${cifInfo.data().group || '100000'}`);
                    const groupInfo = await t.get(groupRef);

                    // Update Iterator Values
                    t.set(transIteratorRef, {iterator: transactionNumber});

                    const piRef = db.collection(bankId).doc('pi').collection('loan-bulk-repayment').doc(transactionNumber.toString());
                    const {glCode, glHead} = determineAccountGL('non-farm-loan', '', false);
                    const {interestGlCode, interestGlHead} = determineInterestGL('non-farm-loan', '', false);

                    const paymentInstruction = {
                        agent: agentMapping.data().cif,
                        agentId: agentCifInfo.data().membershipNumber,
                        agentName: agentCifInfo.data().name,
                        denomination: {},
                        glCode,
                        glHead,
                        interestGlCode,
                        interestGlHead,
                        method: 'cash',
                        narration: `Repayment for ${account}`,
                        author: req.body.email,
                        totalAmount: parseInt(accountInfo.data().installmentAmount) * parseInt(req.body.installment),
                        transDate: systemDate,
                        type: 'credit',
                        trans: [
                            {
                                account: account,
                                cif: accountInfo.data().applicants[0],
                                extraAmount: 0,
                                groupId: cifInfo.data().group || '100000',
                                groupName: groupInfo.data().name,
                                installment: accountInfo.data().installment,
                                installmentAmount: accountInfo.data().installmentAmount,
                                interestInstallment: accountInfo.data().interestInstallment,
                                multiplier: req.body.installment,
                                name: cifInfo.data().name,
                                openingDate: systemDate,
                                passbook: '',
                                principle: parseInt(accountInfo.data().principleInstallment) * parseInt(req.body.installment),
                                principleInstallment: accountInfo.data().principleInstallment,
                                referrer: accountInfo.data().referrer,
                                termPeriod: accountInfo.data().termPeriod,
                            }
                        ],
                    };
                    t.set(piRef, paymentInstruction);

                    res.send({
                        message: 'success',
                        success: `Successfully captured loan repayment with ID: ${transactionNumber}`,
                    });
                });
            }catch (err){
                console.log(err);
                await db.collection('admin').doc('crash').collection('app-loan-repayment').add({
                    ...req.body,
                    author: req.body.email,
                    bankId: bankId,
                    err: err.toString()
                });

                res.send({message: 'captured the error for further evaluation'});
            }
        }else {
            res.send({message: 'mandatory field missing'});
        }
    });
}
