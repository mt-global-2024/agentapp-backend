const express = require('express');
const router = express.Router();
const depositController = require('../../controllers/deposit/depositController');

router.post('/get-account-types', (req, res) => depositController.getAccountTypes(req, res));
router.post('/get-all-accounts', (req, res) => depositController.getAllAccounts(req, res));
router.post('/get-accounts-details', (req, res) => depositController.getAccountsDetails(req, res));
router.post('/get-active-deposit', (req, res) => depositController.getActiveDeposit(req, res));
router.post('/search-rd-account', (req, res) => depositController.searchRdAccount(req, res));

module.exports = router;
