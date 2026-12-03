const admin = require("firebase-admin");
const generateTransId = require('../../functions/generateTransId');
const determineAccountGL = require("../../functions/accountGL");
const determineInterestGL = require("../../functions/interestGL");
const db = admin.firestore();

module.exports = app => {
    app.post('/loan/get-all-account-list-by-group', async function (req, res){
        const loanAccounts = [];
        const accounts = [];

        if (req.body.email && req.body.groupId){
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
            if (referrer){
                const getAccount = await db.collection(bankId).doc('accounts').collection('non-farm-loan').where('referrer', '==', referrer).where('group', '==', req.body.groupId).get();
                getAccount.forEach(function (account){
                    if (account.data().closed !== true){
                        loanAccounts.push({account: account.id, ...account.data()});
                    }
                });

                for (let i = 0; i < loanAccounts.length; i++) {
                    const account = loanAccounts[i]
                    const cifInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(account.applicants[0]).get();
                    const groupInfo = await db.collection(bankId).doc('kyc').collection('mFinance-group').doc(cifInfo.data().group || '100000').get();

                    // Calculate Due Installment
                    const installmentDue = Math.round((new Date() - new Date(account.disbursementDate || account.openingDate)) / (3600 * 24 * 1000 * 7)) + 1 - parseInt(account.installment || 0);
                    const actualInstallmentDue = (installmentDue + parseInt(account.installment) > parseInt(account.termPeriod)) ? parseInt(account.termPeriod) - parseInt(account.installment) : installmentDue;

                    accounts.push({
                        index: i,
                        name: cifInfo.data().name,
                        group: groupInfo.data().name,
                        groupId: groupInfo.data().id,
                        account: account.account,
                        passbook: `${account.passbook || ''}`,
                        disbursement: parseFloat(account.disbursement).toFixed(2),
                        openingDate: new Date(account.disbursementDate || account.openingDate).toLocaleDateString('en-IN'),
                        termPeriod: `${account.termPeriod || ''}`,
                        installment: `${account.installment || ''}`,
                        installmentDueTillDate: `${actualInstallmentDue}`,
                        installmentDue: `${parseInt(account.termPeriod) - parseInt(account.installment)}`,
                        collectedInstallment: 0,
                        installmentAmount: parseInt(account.installmentAmount) || 0,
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

    app.post('/loan/pay-installment-group-wise', async function (req, res){
        if (req.body.email && req.body.transactions && req.body.uid){

            const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
            if (!agentMapping.exists){
                return res.send({message: "You don't have access to this application"});
            }
            const bankId = agentMapping.data().bankId;

            try {
                await db.runTransaction(async (t) => {
                    let transactionNumber;
                    let loanTransLines = [];
                    let groupName = '';
                    let groupId = '';
                    let totalAmount = 0;
                    let agentName = '';
                    let agentId = '';

                    const transactions = JSON.parse(req.body.transactions);
                    const systemDate = req.body.openingDate || new Date().toISOString().slice(0, 10);
                    const {glCode, glHead} = determineAccountGL('non-farm-loan', '', false);
                    const {interestGlCode, interestGlHead} = determineInterestGL('non-farm-loan', '', false);

                    const transIteratorRef = db.collection(bankId).doc('admin').collection('transIterator').doc(systemDate);
                    const getTransIterator = await t.get(transIteratorRef);
                    const transId = getTransIterator.data();
                    if (getTransIterator.exists){
                        transactionNumber = parseInt(transId.iterator) + 1;
                    }else {
                        transactionNumber = generateTransId() + 1;
                    }

                    for (const transValue of transactions) {
                        if (transValue.collectedInstallment >= 0){
                            const accountRef = db.collection(bankId).doc('accounts').collection('non-farm-loan').doc(transValue.account);
                            const accountInfo = await t.get(accountRef);
                            if (!accountInfo.exists){
                                return res.send({message: "Account doesn't exist: " + transValue.account});
                            }else if (accountInfo.data().closed === true){
                                return res.send({message: transValue.account + " is already closed"});
                            }else if (req.body.uid !== agentMapping.data().uid || accountInfo.data().referrer !== agentMapping.data().cif){
                                return res.send({message: "Unauthorized: You don't have access to account" + transValue.account});
                            }
                            const cifRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.data().applicants[0]);
                            const cifInfo = await t.get(cifRef);
                            const agentCifRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(agentMapping.data().cif);
                            const agentCifInfo = await t.get(agentCifRef);
                            const groupRef = db.collection(bankId).doc('kyc').collection('mFinance-group').doc(`${cifInfo.data().group || '100000'}`);
                            const groupInfo = await t.get(groupRef);
                            agentName = agentCifInfo.data().name;
                            agentId = agentCifInfo.id;
                            groupName = groupInfo.data().name;
                            groupId = cifInfo.data().group || '100000';

                            loanTransLines.push({
                                account: transValue.account,
                                cif: accountInfo.data().applicants[0],
                                extraAmount: 0,
                                groupId: cifInfo.data().group,
                                groupName: groupInfo.data().name,
                                installment: accountInfo.data().installment,
                                installmentAmount: accountInfo.data().installmentAmount,
                                interestInstallment: accountInfo.data().interestInstallment,
                                multiplier: transValue.collectedInstallment,
                                name: cifInfo.data().name,
                                openingDate: systemDate,
                                passbook: accountInfo.data().passbook || '',
                                principle: parseInt(accountInfo.data().principleInstallment) * parseInt(transValue.collectedInstallment),
                                principleInstallment: accountInfo.data().principleInstallment,
                                referrer: accountInfo.data().referrer,
                                termPeriod: accountInfo.data().termPeriod,
                            });
                            totalAmount += parseInt(accountInfo.data().installmentAmount) * parseInt(transValue.collectedInstallment);
                        }
                    }

                    // Update Iterator Values
                    t.set(transIteratorRef, {iterator: transactionNumber});

                    const piRef = db.collection(bankId).doc('pi').collection('loan-bulk-repayment').doc(transactionNumber.toString());

                    const paymentInstruction = {
                        group: `Group ${groupName} (${groupId})`,
                        agent: agentMapping.data().cif,
                        agentId: agentId,
                        agentName: agentName,
                        denomination: {},
                        glCode,
                        glHead,
                        interestGlCode,
                        interestGlHead,
                        method: 'cash',
                        narration: `Repayment for group ${groupName}`,
                        author: req.body.email,
                        totalAmount: totalAmount,
                        transDate: systemDate,
                        type: 'credit',
                        trans: loanTransLines,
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

    app.post('/loan/get-loan-transactions-by-agent', async function (req, res){
        const transactions = [];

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
            if (referrer){
                const getPI = await db.collection(bankId).doc('pi').collection('loan-bulk-repayment').where('agent', '==', referrer).get();
                getPI.forEach(function (pi){
                    transactions.push({
                        id: pi.id,
                        ...pi.data()
                    });
                });
                if (transactions.length > 0){
                    res.send({message: 'success', details: transactions});
                }else {
                    res.send({message: 'No eligible Transactions found'});
                }
            }else {
                res.send({message: 'bad request'});
            }
        }else {
            res.send({message: 'bad request'});
        }
    });
}