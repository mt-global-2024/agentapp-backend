const groupLoanService = require('../../services/groupLoan/groupLoanService');

class GroupLoanController {
    async getActiveGroupLoans(req, res) {
        const bankId = req.bankId;
        const employeeId = req.uid;
        try {
            const activeLoans = await groupLoanService.getActiveGroupLoans(bankId, employeeId);
            res.send({
                message: 'Active Group Loans Fetch Successfully.',
                totalActiveLoans: activeLoans.length,
                data: activeLoans,
            });
        } catch (e) {
            console.error(e);
            res.send({ message: 'request rejected' });
        }
    }

    async getAccountsDetails(req, res) {
        const accountNumber = req.body.accountNumber || '';
        if (!accountNumber) return res.send({ message: 'please provide account number' });

        try {
            const bankId = req.bankId;
            const details = await groupLoanService.getAccountsDetails(bankId, accountNumber);
            if (!details) {
                return res.send({ message: "Account not found" });
            }
            res.send({
                message: "success",
                data: details
            });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async createTransaction(req, res) {
        const accountNumber = req.body.accountNumber || '';

        try {
            const bankId = req.bankId;
            if (!accountNumber) {
                return res.send({ message: 'please provide account number' });
            }

            // Assign uid to the request body since frontend no longer sends it
            req.body.uid = req.uid;

            const transactionId = await groupLoanService.createTransaction(bankId, req.body);
            res.send({ success: true, message: "success", transactionId: transactionId });
        } catch (e) {
            console.error('Error in creating group loan transaction:', e);
            res.send({ success: false, message: 'request rejected', error: e.message });
        }
    }
}

module.exports = new GroupLoanController();
