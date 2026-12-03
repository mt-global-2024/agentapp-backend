const express = require('express');
const router = express.Router();
const authController = require('../../controllers/auth/authController');

router.post('/get-user-profile', (req, res) => authController.getUserProfile(req, res));

module.exports = router;