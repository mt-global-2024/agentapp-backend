const loanService = require('../../services/loan/loanService');
const loanCalculateService = require('../../services/loan/loanCalculateService');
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
            const employeeId = req.uid;
            const statusFilter = (req.body.status || 'active').toString().toLowerCase();
            const accounts = await loanService.getAllAccounts(bankId, employeeId, statusFilter);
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

    async getPlans(req, res) {
        try {
            const bankId = req.bankId;
            const loanType = (req.body.loanType || 'loan').toString();
            const plans = await loanService.getPlans(bankId, loanType);
            return res.status(200).send({
                success: true,
                plans,
            });
        } catch (e) {
            console.error('Error fetching loan plans:', e);
            return res.status(500).send({ success: false, error: 'Failed to load loan plans.' });
        }
    }

    async calculateEMI(req, res) {
        try {
            const { loanAmount } = req.body;
            if (!loanAmount) {
                return res.status(400).send({ success: false, error: 'Loan Amount is required.' });
            }

            const result = loanCalculateService.calculatePlan(req.body);
            const charges = loanCalculateService.calculateCharges(parseFloat(loanAmount), req.body);

            return res.status(200).send({
                success: true,
                ...result,
                ...charges,
            });
        } catch (error) {
            console.error('Calculation Controller Error:', error);
            return res.status(400).send({
                success: false,
                error: error.message || 'Failed to calculate EMI. Please check your inputs.',
            });
        }
    }

    async applyLoan(req, res) {
        const bankId = req.bankId;
        const employeeId = req.uid;
        try {
            const result = await loanService.submitLoanApplication(bankId, employeeId, req.body);
            return res.status(200).send({
                success: true,
                message: `Loan application submitted successfully with Account Number ${result.accountNumber}`,
                accountNumber: result.accountNumber,
            });
        } catch (error) {
            console.error('Apply Loan Error:', error);
            return res.status(400).send({
                success: false,
                error: error.message || 'Failed to submit loan application.',
            });
        }
    }

    async checkMemberLoan(req, res) {
        const bankId = req.bankId;
        const memberId = (req.body.memberId || '').toString().trim();
        if (!memberId) {
            return res.status(400).send({ success: false, error: 'memberId is required.' });
        }
        try {
            const openLoan = await loanService.findOpenLoanForMember(bankId, memberId);
            return res.status(200).send({
                success: true,
                hasOpenLoan: Boolean(openLoan),
                openLoan: openLoan || null,
            });
        } catch (error) {
            console.error('Check Member Loan Error:', error);
            return res.status(500).send({ success: false, error: 'Failed to check member loans.' });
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
