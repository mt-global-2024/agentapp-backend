const express = require('express');
const router = express.Router();
const utilsController = require('../../controllers/utils/utilsController');

router.post('/get-active-counts', (req, res) => utilsController.getActiveCounts(req, res));

module.exports = router;
