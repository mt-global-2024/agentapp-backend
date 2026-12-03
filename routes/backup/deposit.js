const admin = require("firebase-admin");
const {internalUser} = require("./config_const");
const generateTransId = require("../../functions/generateTransId");
const determineAccountGL = require("../../functions/accountGL");
const db = admin.firestore();

module.exports = app => {
    app.post('/deposit/get-account-statement', async function (req, res){
        const transactions = [];

        if (req.body.passbook && req.body.uid){
            try {
                const agentMapping = await db.collection('admin').doc('organization').collection('agents').doc(req.body.uid).get();
                if (agentMapping.exists){
                    const passbook = req.body.passbook;
                    const accountStr = '000000000000000';
                    const account = `1${accountStr.slice(0, (11 - passbook.length))}${passbook}`;

                    const bankId = agentMapping.data().bankId;
                    const accountInfo = await db.collection(bankId).doc('accounts').collection('daily-savings').doc(account).get();

                    if (accountInfo.exists){
                        if (agentMapping.data().cif === accountInfo.data().referrer){
                            const cifInfo = await db.collection(bankId).doc('kyc').collection('member-kyc').doc(accountInfo.data().applicants[0]).get();
                            const getTransactions = await db.collection(bankId).doc('accounts').collection('daily-savings').doc(account).collection('transaction').orderBy('date').get();
                            getTransactions.forEach(function (trans){
                                transactions.push({
                                    id: trans.id,
                                    date: new Date(trans.data().entryDate).toLocaleDateString('en-IN') || '',
                                    narration: trans.data().narration || 'Recurring Deposit Installments',
                                    amount: `${trans.data().type === 'debit' ? '-' : '+'} ${parseFloat(trans.data().amount).toFixed(2)}`,
                                    balance: (parseFloat(trans.data().balance) + ((trans.data().type === 'debit' ? -1 : 1) * parseFloat(trans.data().amount))).toFixed(2),
                                });
                            });
                            res.send({
                                message: 'success',
                                account: account,
                                name: cifInfo.data().name,
                                passbook: '',
                                installment: accountInfo.data().installment.toString(),
                                balance: parseFloat(accountInfo.data().balance).toFixed(2),
                                transactions: transactions,
                                uuid: cifInfo.data().uuid || '#'
                            });
                        }else {
                            res.send({message: "This account is associated with other CP"});
                        }
                    }else {
                        return res.send({message: 'Invalid Passbook Number'});
                    }
                }else {
                    res.send({message: "You don't have access to this application"});
                }
            } catch (e) {
                res.send({message: 'request rejected'});
                console.log('Transaction failure:', e);
            }
        }else {
            res.send({message: 'bad request'});
        }
    });

    app.post('/deposit/get-all-account-list', async function (req, res){
        const accounts = [];
        const processedAccounts = [];
        const accountType = ['mFinance-savings', 'fixed-deposit']

        Date.prototype.addDays = function(days) {
            let date = new Date(this.valueOf());
            date.setDate(date.getDate() + days);
            return date;
        }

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
                for (let i = 0; i < accountType.length; i++) {
                    const accountInformation = await db.collection(bankId).doc('accounts').collection(accountType[i]).where('referrer', '==', referrer).get();
                    accountInformation.forEach(function (account){
                        if (account.data().closed !== true && account.data().appHidden !== true){
                            accounts.push({
                                account: account.id,
                                details: account.data(),
                            });
                        }
                    });
                }

                const accountCount = accounts.length;
                for (let i = 0; i < accountCount; i++) {
                    const getCif = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accounts[i].details.applicants[0]).get();
                    const obj = {
                        serial: i + 1,
                        name: getCif.data().name,
                        account: accounts[i].account,
                        passbook: `${accounts[i].details.oldAccount}`,
                        balance: parseFloat(accounts[i].details.balance).toFixed(2),
                        openingDate: new Date(accounts[i].details.openingDate).toLocaleDateString('en-IN'),
                        closingDate: new Date(accounts[i].details.openingDate).addDays(parseFloat(accounts[i].details.term) * 365).toLocaleDateString('en-IN'),
                        term: `${accounts[i].details.term} Year`
                    }
                    processedAccounts.push(obj);
                }
                if (processedAccounts.length > 0){
                    res.send({
                        message: `success`,
                        details: processedAccounts
                    });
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

    app.post('/deposit/get-account-details', async function (req, res){
        if (req.body.passbook && req.body.email){
            try {
                const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
                if (agentMapping.exists){
                    const bankId = agentMapping.data().bankId;
                    const passbook = req.body.passbook;
                    const accountStr = '000000000000000';
                    const account = `1${accountStr.slice(0, (11 - passbook.length))}${passbook}`;

                    const accountInfo = await db.collection(bankId).doc('accounts').collection('mFinance-savings').doc(account).get();
                    if (!accountInfo.exists){
                        res.send({message: 'Invalid Passbook Number'});
                    }else if (accountInfo.data().closed === true){
                        res.send({message: 'Invalid Passbook Number or closed account.'});
                    } else {
                        const getReferrerInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.data().referrer).get();

                        if (getReferrerInfo.data().email === req.body.email){
                            const getCifInfo = await db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.data().applicants[0]).get();
                            res.send({
                                message: 'success',
                                account: accountInfo.data().account,
                                name: getCifInfo.data().name,
                                passbook: accountInfo.data().oldAccount || accountInfo.data().passbook,
                                installment: parseInt(accountInfo.data().installment),
                                balance: parseFloat(accountInfo.data().balance),
                                uuid: getCifInfo.data().uuid || '#'
                            });
                        }else {
                            res.send({message: "This account is associated with other CP"});
                        }
                    }
                }else {
                    res.send({message: "You don't have access to this application"});
                }
            } catch (e) {
                res.send({message: 'request rejected'});
                console.log('Transaction failure:', e);
            }
        }else {
            res.send({message: 'bad request'});
        }
    });

    app.post('/deposit/pay-deposit-amount', async function (req, res){
        if (req.body.email && req.body.passbook && req.body.amount && req.body.uid){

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
                    const account = `1${accountStr.slice(0, (11 - passbook.length))}${passbook}`;

                    const transIteratorRef = db.collection(bankId).doc('admin').collection('transIterator').doc(systemDate);
                    const getTransIterator = await t.get(transIteratorRef);
                    const transId = getTransIterator.data();
                    if (getTransIterator.exists){
                        transactionNumber = parseInt(transId.iterator) + 1;
                    }else {
                        transactionNumber = generateTransId() + 1;
                    }

                    const accountRef = db.collection(bankId).doc('accounts').collection('mFinance-savings').doc(account);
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

                    // Update Iterator Values
                    t.set(transIteratorRef, {iterator: transactionNumber});

                    const piRef = db.collection(bankId).doc('pi').collection('bulk-renewal').doc(transactionNumber.toString());
                    const {glCode, glHead} = determineAccountGL('mFinance-savings', '', false);

                    const paymentInstruction = {
                        agent: agentMapping.data().cif,
                        agentId: agentCifInfo.data().membershipNumber,
                        agentName: agentCifInfo.data().name,
                        author: req.body.email,
                        date: systemDate,
                        denomination: {},
                        glCode,
                        glHead,
                        method: 'cash',
                        narration: `Repayment for ${account}`,
                        totalAmount: parseInt(req.body.amount),
                        transDate: systemDate,
                        type: 'credit',
                        trans: [
                            {
                                account: account,
                                agent: agentMapping.data().cif,
                                amount: parseInt(req.body.amount),
                                installment: `${parseInt(accountInfo.data().installment) + 1}`,
                                name: cifInfo.data().name,
                                passbook:  accountInfo.data().passbook || accountInfo.data().oldAccount,
                            }
                        ],
                    };
                    t.set(piRef, paymentInstruction);

                    res.send({
                        message: 'success',
                        success: `Successfully captured deposit with ID: ${transactionNumber}`,
                    });
                });
            }catch (err){
                console.log(err);
                await db.collection('admin').doc('crash').collection('app-deposit-collection').add({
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
