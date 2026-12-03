const loanService = require('../../services/loan/loanService');
const depositService = require('../../services/deposit/depositService');
const groupLoanService = require('../../services/groupLoan/groupLoanService');

class LoanController {
    async getAccountTypes(req, res) {
        const bankId = req.bankId;
        try {
            const loanTypes = await loanService.getAccountTypes(bankId);
            res.send({
                message: 'success',
                accountTypes: loanTypes
            });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async getAllAccounts(req, res) {
        try {
            const bankId = req.bankId;
            const accounts = await loanService.getAllAccounts(bankId);
            res.send({
                message: "success",
                data: accounts,
            });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async getAccountsDetails(req, res) {
        const accountNumber = req.body.accountNumber || '';
        if (!accountNumber) return res.send({ message: 'please provide account number' });

        try {
            const bankId = req.bankId;
            const details = await loanService.getAccountsDetails(bankId, accountNumber);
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

    async getActiveLoans(req, res) {
        const bankId = req.bankId;
        const employeeId = req.uid;
        try {
            const activeLoans = await loanService.getActiveLoans(bankId, employeeId);
            res.send({
                message: 'Active Loans Fetch Successfully.',
                totalActiveLoans: activeLoans.length,
                data: activeLoans,
            });
        } catch (e) {
            console.error(e);
            res.send({ message: 'request rejected' });
        }
    }



    async getLoanApplicationStatus(req, res) {
        const accountNumber = req.body.accountNumber || '';
        if (!accountNumber) return res.send({ message: 'please provide account number' });

        try {
            const bankId = req.bankId;
            const result = await loanService.getLoanApplicationStatus(bankId, accountNumber);
            if (result.found) {
                const { found, ...data } = result;
                return res.send(data);
            }
            res.send({ message: "Loan Account not found for " + accountNumber });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async getAccountForDropdown(req, res) {
        const bankId = req.bankId;
        const searchKeyword = req.body.searchKeyword;
        const uid = req.uid;

        try {
            const applicableAccounts = await loanService.getAccountForDropdown(bankId, searchKeyword, uid);
            return res.status(200).send({
                message: 'success',
                applicableAccounts: applicableAccounts,
            });
        } catch (err) {
            console.error(err);
            return res.status(500).send({
                message: "Server error",
                error: err.message,
            });
        }
    }

    async createLoanAccount(req, res) {
        const bankId = req.bankId;
        const { memberId, loanAmount, interestRate, totalEMI, openingDate, schemeCode, applicants } = req.body;

        if (!memberId || !loanAmount || !interestRate || !totalEMI || !openingDate || !schemeCode || !applicants) {
            return res.status(400).send({
                message: "Please provide all required fields.",
            });
        }

        try {
            const accountNumber = await loanService.createLoanAccount(bankId, req.body);
            return res.send({ success: true, message: "Loan Application created successfully.", accountNumber });
        } catch (e) {
            console.error("Loan application creation failure:", e);
            res.status(500).send({
                message: "Request rejected",
                details: e.message,
            });
        }
    }

    async getLoanPlans(req, res) {
        const bankIdSelf = req.bankId;
        try {
            const plans = await loanService.getLoanPlans(bankIdSelf);
            res.send({
                success: 'Plans fetched successfully',
                plans
            });
        } catch (e) {
            res.status(500).send({
                success: false,
                message: 'Request rejected due to server error.',
            });
        }
    }

    async getAccountsDetailsForTransaction(req, res) {
        const accountNumber = req.body.accountNumber || '';

        try {
            const bankId = req.bankId;
            if (!accountNumber) {
                return res.send({ message: 'please provide account number' });
            }

            const details = await loanService.getAccountsDetailsForTransaction(bankId, accountNumber);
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

            const transactionId = await loanService.createTransaction(bankId, req.body);
            res.send({ message: "success", transactionId: transactionId });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }
}

module.exports = new LoanController();
