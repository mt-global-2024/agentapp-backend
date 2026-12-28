const express = require('express');
const router = express.Router();
const utilsController = require('../../controllers/utils/utilsController');

router.post('/get-active-counts', (req, res) => utilsController.getActiveCounts(req, res));
router.post('/get-bank-accounts', (req, res) => utilsController.getBankAccounts(req, res));

module.exports = router;
