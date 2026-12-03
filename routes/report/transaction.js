const express = require('express');
const router = express.Router();
const reportController = require('../../controllers/report/reportController');

router.post('/get-all-loan-transactions', (req, res) => reportController.getAllLoanTransactions(req, res));
router.post('/get-all-group-loan-transactions', (req, res) => reportController.getAllGroupLoanTransactions(req, res));
router.post('/get-all-deposit-transactions', (req, res) => reportController.getAllDepositTransactions(req, res));
router.post('/get-recent-transactions', (req, res) => reportController.getRecentTransactions(req, res));

module.exports = router;
