const express = require('express');
const router = express.Router();
const loanController = require('../../controllers/loan/loanController');

router.post('/create-loan-account', (req, res) => loanController.createLoanAccount(req, res));
router.post('/get-loan-plans', (req, res) => loanController.getLoanPlans(req, res));

module.exports = router;
