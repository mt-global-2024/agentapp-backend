const express = require('express');
const router = express.Router();
const loanController = require('../../controllers/loan/loanController');

router.post('/get-account-types', (req, res) => loanController.getAccountTypes(req, res));
router.post('/get-all-accounts', (req, res) => loanController.getAllAccounts(req, res));
router.post('/get-accounts-details', (req, res) => loanController.getAccountsDetails(req, res));
router.post('/get-active-loan', (req, res) => loanController.getActiveLoans(req, res));
router.post('/get-loan-application-status', (req, res) => loanController.getLoanApplicationStatus(req, res));
router.post('/get-account-for-dropdown', (req, res) => loanController.getAccountForDropdown(req, res));
router.post('/get-plans', (req, res) => loanController.getPlans(req, res));
router.post('/calculate-emi', (req, res) => loanController.calculateEMI(req, res));
router.post('/apply-loan', (req, res) => loanController.applyLoan(req, res));
router.post('/check-member-loan', (req, res) => loanController.checkMemberLoan(req, res));

module.exports = router;
