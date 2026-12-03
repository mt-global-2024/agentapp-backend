const express = require('express');
const router = express.Router();
const loanController = require('../../controllers/loan/loanController');

router.post('/get-accounts-details-for-transaction', (req, res) => loanController.getAccountsDetailsForTransaction(req, res));
router.post('/create-transaction', (req, res) => loanController.createTransaction(req, res));

module.exports = router;
