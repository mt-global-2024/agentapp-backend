const express = require('express');
const router = express.Router();
const reportController = require('../../controllers/report/reportController');

router.post('/get-loan-due-list', (req, res) => reportController.getLoanDueList(req, res));

module.exports = router;
