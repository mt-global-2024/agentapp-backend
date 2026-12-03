const reportService = require('../../services/report/reportService');

class ReportController {
    async getLoanDueList(req, res) {
        const type = req.body.accountType || '';
        if (!type) return res.send({ message: 'please provide account type' });

        try {
            const bankId = req.bankId;
            const accounts = await reportService.getLoanDueList(bankId, type);
            res.send({
                message: "success",
                data: accounts,
            });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async getAllLoanTransactions(req, res) {
        const bankId = req.bankId;
        const { uid } = req.body;

        if (!uid) {
            return res.status(400).send({ success: false, message: "User ID (uid) is required." });
        }

        try {
            const transactions = await reportService.getAllLoanTransactions(bankId, uid);
            res.send({
                success: true,
                message: "Successfully fetched all loan transactions.",
                data: transactions,
            });
        } catch (error) {
            console.error('Error fetching all loan transactions:', error);
            res.status(500).send({ success: false, message: "Failed to fetch loan transactions. Error: " + error.message });
        }
    }

    async getAllGroupLoanTransactions(req, res) {
        const bankId = req.bankId;
        const { uid } = req.body;

        if (!uid) {
            return res.status(400).send({ success: false, message: "User ID (uid) is required." });
        }

        try {
            const transactions = await reportService.getAllGroupLoanTransactions(bankId, uid);
            res.send({
                success: true,
                message: "Successfully fetched all group loan transactions.",
                data: transactions,
            });
        } catch (error) {
            console.error('Error fetching all group loan transactions:', error);
            res.status(500).send({ success: false, message: "Failed to fetch group loan transactions. Error: " + error.message });
        }
    }

    async getAllDepositTransactions(req, res) {
        const bankId = req.bankId;
        const { uid } = req.body;

        if (!uid) {
            return res.status(400).send({ success: false, message: "User ID (uid) is required." });
        }

        try {
            const transactions = await reportService.getAllDepositTransactions(bankId, uid);
            return res.send({
                success: true,
                message: "Deposit transactions fetched successfully.",
                data: transactions
            });
        } catch (error) {
            console.error('Error fetching deposit transactions:', error);
            return res.status(500).send({ success: false, message: "Failed to fetch deposit transactions." });
        }
    }

    async getRecentTransactions(req, res) {
        const bankId = req.bankId;
        const { uid } = req.body;

        if (!uid) {
            return res.status(400).send({ success: false, message: "User ID (uid) is required." });
        }

        try {
            const result = await reportService.getRecentTransactions(bankId, uid);
            return res.send({
                success: true,
                message: "Successfully fetched recent transactions.",
                loanTransactions: result.loanTransactions,
                depositTransactions: result.depositTransactions
            });
        } catch (error) {
            console.error('Error fetching recent transactions:', error);
            res.status(500).send({ success: false, message: "Failed to fetch transactions." });
        }
    }
}

module.exports = new ReportController();
