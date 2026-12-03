process.env.TZ = 'Asia/Kolkata';
require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const admin = require("firebase-admin");
const jwt = require('jsonwebtoken');

admin.initializeApp();

// Initialize packages or middlewares
const app = express();
const PORT = process.env.PORT || 5001;

// CORS Support for Web & Local Development
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// app.use(helmet());
app.use(bodyParser.json({ limit: "1mb" }));
app.use(bodyParser.urlencoded({extended: true}));

// Health check / Root status endpoint
app.get('/', (req, res) => {
  res.status(200).json({
    status: 'online',
    service: 'mPanel Agent Backend API',
    message: 'Backend server is running successfully',
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'healthy' });
});

app.post('*', function (req, res, next){
  let uid = req.body.uid;
  if (!uid && req.body.cstAuthToken) {
    try {
      const decoded = jwt.decode(req.body.cstAuthToken);
      if (decoded && decoded.uid) {
        uid = decoded.uid;
        req.body.uid = uid;
      }
    } catch (e) {
      console.error('Failed to decode token in server.js:', e.message);
    }
  }
  if (!uid){
    return res.sendStatus(403);
  }
  next();
});

// Routes
app.use('/auth', require('./routes/auth/authRoute'));

// 2. Add Global Protection Middleware Here
const authenticateAndGetBankId = require('./middleware/auth');
app.use(authenticateAndGetBankId);

app.use('/auth', require('./routes/auth/general'));

// Deposit Routes
app.use('/deposit', require('./routes/deposit/general'));
app.use('/deposit', require('./routes/deposit/transaction'));
app.use('/deposit', require('./routes/deposit/depositOpening'));

// Loan Routes
app.use('/loan', require('./routes/loan/general'));
app.use('/loan', require('./routes/loan/transaction'));
app.use('/loan', require('./routes/loan/loanOpening'));

// Group Loan Routes
app.use('/group-loan', require('./routes/groupLoan/general'));

// Utils Routes
app.use('/utils', require('./routes/utils/general'));

// Member Routes
app.use('/member', require('./routes/member/member'));

// Reports Route
app.use('/reports', require('./routes/report/transaction'));
app.use('/report', require('./routes/report/dueLoan'));
app.use('/report', require('./routes/report/demandSheet'));
app.use('/reports', require('./routes/report/demandSheet'));

app.all('*', function (req, res){
  res.sendStatus(403);
});

app.listen(PORT, function() {
  console.log(`Server started on http://localhost:${PORT}`);
});