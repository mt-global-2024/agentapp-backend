const express = require('express');
const router = express.Router();
const authController = require('../../controllers/auth/authController');

router.post('/login-session', (req, res) => authController.loginSession(req, res));
router.post('/session-logout', (req, res) => authController.logoutSession(req, res));
router.get('/app-version', (req, res) => authController.getAppVersion(req, res));
router.get('/pincode/:pincode', async (req, res) => {
  const { pincode } = req.params;
  const userAgents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
  ];

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const headers = {
        'User-Agent': userAgents[attempt % userAgents.length],
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache'
      };
      const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, { headers });
      const data = await response.json();
      if (Array.isArray(data) && data.length > 0) {
        return res.json(data);
      }
    } catch (err) {
      console.warn(`[Agent-Pincode] Attempt ${attempt + 1} failed for ${pincode}:`, err.message);
      if (attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  }
  return res.json([{ Status: 'Error', Message: 'Failed to fetch pincode details', PostOffice: null }]);
});

module.exports = router;
