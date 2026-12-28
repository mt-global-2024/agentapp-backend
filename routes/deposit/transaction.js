const express = require('express');
const router = express.Router();
const depositController = require('../../controllers/deposit/depositController');

router.post('/get-accounts-details-for-transaction', (req, res) => depositController.getAccountsDetailsForTransaction(req, res));
router.post('/create-transaction', (req, res) => depositController.createTransaction(req, res));
router.post('/savings-transaction', (req, res) => depositController.submitSavingsTransaction(req, res));
router.get('/get-all-deposit-transactions', (req, res) => depositController.getAllDepositTransactions(req, res));

module.exports = router;
