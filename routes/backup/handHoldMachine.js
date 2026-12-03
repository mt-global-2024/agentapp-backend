const admin = require("firebase-admin");
const generateTransId = require("../../functions/generateTransId");
const determineAccountGL = require("../../functions/accountGL");
const db = admin.firestore();

module.exports = app => {
  app.post('/api/hand-hold/receive', async function (req, res){
    const transRow = [];
    const rejectedRow = [];
    let agentDetails = {
      agent: '',
      agentId: '',
      agentName: '',
    };
    let totalAmount = 0;

    if (req.body.email){
      const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
      if (!agentMapping.exists){
        return res.send({message: "You don't have access to this application"});
      }
      const bankId = agentMapping.data().bankId;

      try {
        await db.runTransaction(async (t) => {
          let transactionNumber;
          const systemDate = new Date().toISOString().slice(0, 10);

          const transIteratorRef = db.collection(bankId).doc('admin').collection('transIterator').doc(systemDate);
          const getTransIterator = await t.get(transIteratorRef);
          const transId = getTransIterator.data();
          if (getTransIterator.exists){
            transactionNumber = parseInt(transId.iterator) + 1;
          }else {
            transactionNumber = generateTransId() + 1;
          }

          for (const transaction of req.body.transactions) {
            const accountRef = db.collection(bankId).doc('accounts').collection('mFinance-savings').doc(transaction.account);
            const accountInfo = await t.get(accountRef);
            if (!accountInfo.exists){
              rejectedRow.push({...transaction, reason: "Account doesn't exist"});
              continue;
            }else if (accountInfo.data().closed === true){
              rejectedRow.push({...transaction, reason: "Account is already closed"});
              continue;
            }

            const cifRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.data().applicants[0]);
            const cifInfo = await t.get(cifRef);
            const agentCifRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.data().referrer);
            const agentCifInfo = await t.get(agentCifRef);
            transRow.push({
              account: transaction.account,
              agent: accountInfo.data().referrer,
              amount: transaction.amount,
              installment: `${parseInt(accountInfo.data().installment) + 1}`,
              name: cifInfo.data().name,
              passbook:  accountInfo.data().passbook || accountInfo.data().oldAccount,
            });
            agentDetails = {
              agent: accountInfo.data().referrer,
              agentId: agentCifInfo.data().membershipNumber,
              agentName: agentCifInfo.data().name,
            };
            totalAmount += parseInt(transaction.amount);
          }

          // Update Iterator Values
          t.set(transIteratorRef, {iterator: transactionNumber});

          const piRef = db.collection(bankId).doc('pi').collection('bulk-renewal').doc(transactionNumber.toString());
          const {glCode, glHead} = determineAccountGL('mFinance-savings', '', false);

          const paymentInstruction = {
            agent: agentDetails.agent,
            agentId: agentDetails.agentId,
            agentName: agentDetails.agentName,
            author: 'Hand Hold Machine',
            date: systemDate,
            denomination: {},
            glCode,
            glHead,
            method: 'cash',
            narration: `Deposit Collection by ${agentDetails.agentName}`,
            totalAmount: totalAmount,
            transDate: systemDate,
            type: 'credit',
            trans: transRow,
          };
          t.set(piRef, paymentInstruction);

          res.status(200).send({
            message: 'success',
            success: `Successfully captured deposit with ID: ${transactionNumber}`,
            rejected: rejectedRow,
          });
        });
      }catch (err){
        console.log(err);
        await db.collection('admin').doc('crash').collection('handhold-deposit-collection').add({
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

  app.post('/api/hand-hold/get-agents', async function (req, res){
    const agentArray = [];
    if (req.body.email){
      const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
      if (!agentMapping.exists){
        return res.send({message: "You don't have access to this application"});
      }
      const bankId = agentMapping.data().bankId;

      const agentRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').where('membership', '==', true);
      const agentSnapshot = await agentRef.get();
      agentSnapshot.forEach(doc => {
        agentArray.push({
          agent: doc.id,
          code: parseInt(doc.id.slice(2, 11)).toString(),
          agentId: doc.data().membershipNumber,
          agentName: doc.data().name,
        });
      });

      res.status(200).send({agentArray});
    }else {
      res.send({message: 'mandatory field missing'});
    }
  });

  app.post('/api/hand-hold/get-deposits-by-agents', async function (req, res){
    const accounts = [];
    if (req.body.email){
      const agentMapping = await db.collection('admin').doc('app-access').collection('mFinance-agent').doc(req.body.email).get();
      if (!agentMapping.exists){
        return res.send({message: "You don't have access to this application"});
      }
      const bankId = agentMapping.data().bankId;
      const cifStr = '000000000000000';
      const agentCode = req.body.agentCode;
      const agentKyc = `13${cifStr.slice(0, (9 - agentCode.length))}${agentCode}`
      const accountArray = [];
      const accountRef = db.collection(bankId).doc('accounts').collection('mFinance-savings').where('referrer', '==', agentKyc);
      const accountSnapshot = await accountRef.get();
      accountSnapshot.forEach(doc => {
        // 2023-09-06 to 06.09.23
        const openingDate = doc.data().openingDate
        accountArray.push({
          account: doc.id,
          kyc: doc.data().applicants[0],
          balance: parseFloat(doc.data().balance),
          openingDate: openingDate.slice(8, 10) + '.' + openingDate.slice(5, 7) + '.' + openingDate.slice(2, 4),
        });
      });

      for (const accountInfo of accountArray) {
        const cifRef = db.collection(bankId).doc('kyc').collection('mFinance-cif').doc(accountInfo.kyc);
        const cifInfo = await cifRef.get();
        accounts.push({
          account: accountInfo.account,
          balance: accountInfo.balance,
          name: cifInfo.data().name.length > 20 ? cifInfo.data().name.substring(0, 20) : cifInfo.data().name,
          openingDate: accountInfo.openingDate,
        });
        console.log(accountInfo.account + " -> " + accountInfo.openingDate);
      }

      res.status(200).send({accounts});
    }else {
      res.send({message: 'mandatory field missing'});
    }
  });
}
