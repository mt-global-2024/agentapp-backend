const express = require('express');
const router = express.Router();
const depositController = require('../../controllers/deposit/depositController');

router.post('/create-deposit-account', (req, res) => depositController.createDepositAccount(req, res));
router.post('/get-deposit-plans', (req, res) => depositController.getDepositPlans(req, res));

module.exports = router;
