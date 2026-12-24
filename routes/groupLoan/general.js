const express = require('express');
const router = express.Router();
const groupLoanController = require('../../controllers/groupLoan/groupLoanController');

router.post('/get-active-group-loan', (req, res) => groupLoanController.getActiveGroupLoans(req, res));
router.post('/get-all-accounts', (req, res) => groupLoanController.getAllAccounts(req, res));
router.post('/get-accounts-details', (req, res) => groupLoanController.getAccountsDetails(req, res));
router.post('/create-transaction', (req, res) => groupLoanController.createTransaction(req, res));
router.post('/apply-group-loan', (req, res) => groupLoanController.applyGroupLoan(req, res));

module.exports = router;
