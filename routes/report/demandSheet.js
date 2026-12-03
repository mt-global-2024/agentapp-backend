const express = require('express');
const router = express.Router();
const demandSheetController = require('../../controllers/report/demandSheetController');

router.post('/demand-sheet', (req, res) => demandSheetController.getDemandSheet(req, res));

module.exports = router;
