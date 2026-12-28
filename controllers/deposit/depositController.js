const depositService = require('../../services/deposit/depositService');

class DepositController {
    async getAccountTypes(req, res) {
        const bankId = req.bankId;
        try {
            const depositTypes = await depositService.getAccountTypes(bankId);
            res.send({
                message: 'success',
                accountTypes: depositTypes
            });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async getAllAccounts(req, res) {
        const type = req.body.accountType || '';
        if (!type) return res.send({ message: 'please provide account type' });

        try {
            const bankId = req.bankId;
            const accounts = await depositService.getAllAccounts(bankId, type);
            res.send({
                message: "success",
                data: accounts,
            });
        } catch (e) {
            console.error(e);
            res.send({ message: 'request rejected' });
        }
    }

    async getAccountsDetails(req, res) {
        const type = req.body.accountType || '';
        const accountNumber = req.body.accountNumber || '';
        if (!type) return res.send({ message: 'please provide account type' });

        try {
            const bankId = req.bankId;
            if (!type && !accountNumber) {
                return res.send({ message: 'please provide account type and account number' });
            }

            const accountDetails = await depositService.getAccountsDetails(bankId, type, accountNumber);
            if (!accountDetails) {
                return res.send({ message: "Account not found" });
            }

            res.send({
                message: "success",
                data: accountDetails
            });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async getActiveDeposit(req, res) {
        const bankId = req.bankId;
        const employeeId = req.uid;
        try {
            const activeDeposits = await depositService.getActiveDeposit(bankId, employeeId);
            res.send({
                message: 'Active Deposits Fetched Successfully.',
                totalActiveDeposits: activeDeposits.length,
                data: activeDeposits,
            });
        } catch (e) {
            console.error(e);
            res.send({ message: 'request rejected' });
        }
    }

    async searchRdAccount(req, res) {
        const bankId = req.bankId;
        const accountType = 'recurring-deposit';
        const searchKeyword = req.body.accountNumber;
        const uid = req.uid;

        if (!searchKeyword) {
            return res.status(400).send({ message: 'Account Number is required.' });
        }

        try {
            const applicableAccounts = await depositService.getAccountForDropdown(
                bankId,
                accountType,
                searchKeyword,
                uid
            );

            return res.status(200).send({
                message: 'success',
                applicableAccounts: applicableAccounts,
            });
        } catch (e) {
            console.error('Dropdown search failed:', e);
            return res.status(500).send({ message: 'Internal Server Error. Failed to search accounts' });
        }
    }

    async checkMemberSavings(req, res) {
        const bankId = req.bankId;
        const { memberId } = req.body;
        if (!memberId) {
            return res.status(400).send({ success: false, message: "memberId is required." });
        }
        try {
            const result = await depositService.checkMemberSavings(bankId, memberId);
            return res.send({ success: true, ...result });
        } catch (e) {
            return res.status(500).send({ success: false, message: e.message });
        }
    }

    async createDepositAccount(req, res) {
        const bankId = req.bankId;
        const {
            memberId,
            accountType,
            depositAmount,
            openingFees,
            openingDate,
            schemeName,
            schemeCode,
            memberName,
        } = req.body;

        const isSavings = accountType === "savings";
        if (!memberId || !accountType || !openingDate || !schemeName || !schemeCode || !memberName) {
            return res.status(400).send({
                message: "Please provide all required fields.",
            });
        }

        if (!isSavings && (depositAmount === undefined || openingFees === undefined || typeof depositAmount !== "number" || depositAmount <= 0)) {
            return res.status(400).send({
                message: "Invalid deposit amount. Must be a positive number.",
            });
        }

        try {
            const accountNumber = await depositService.createDepositAccount(
                bankId,
                req.body,
                req.uid || req.email || "mobile-app"
            );

            return res.send({ success: true, message: "Account created successfully.", accountNumber });
        } catch (e) {
            console.error("Account creation failure:", e);
            res.status(500).send({
                message: "Request rejected",
                details: e.message,
            });
        }
    }

    async getDepositPlans(req, res) {
        const bankIdSelf = req.bankId;
        const accountType = req.body.accountType;

        try {
            const plans = await depositService.getDepositPlans(bankIdSelf, accountType);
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
        const type = req.body.accountType || '';
        const accountNumber = req.body.accountNumber || '';
        if (!type) return res.send({ message: 'please provide account type' });

        try {
            const bankId = req.bankId;
            if (!type && !accountNumber) {
                return res.send({ message: 'please provide account type and account number' });
            }

            const details = await depositService.getAccountsDetailsForTransaction(bankId, type, accountNumber);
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

    async submitSavingsTransaction(req, res) {
        const bankId = req.bankId;
        try {
            const transactionId = await depositService.submitSavingsTransaction(bankId, {
                ...req.body,
                uid: req.uid,
            });
            return res.send({
                success: true,
                message: `Transaction ${transactionId} submitted for approval.`,
                transactionId,
            });
        } catch (e) {
            return res.status(400).send({
                success: false,
                message: e.message || 'Failed to submit savings transaction',
            });
        }
    }

    async createTransaction(req, res) {
        const type = req.body.accountType || '';
        const accountNumber = req.body.accountNumber || '';
        if (!type) return res.send({ message: 'please provide account type' });

        try {
            const bankId = req.bankId;
            if (!type && !accountNumber) {
                return res.send({ message: 'please provide account type and account number' });
            }

            const transactionId = await depositService.createTransaction(bankId, req.body);
            res.send({ message: "success", id: transactionId });
        } catch (e) {
            console.error('Error:', e);
            res.send({ message: 'request rejected' });
        }
    }



    async getAllDepositTransactions(req, res) {
        const bankId = req.bankId;
        try {
            const transactions = await depositService.getAllDepositTransactions(bankId, req.body.uid);
            if (transactions.length === 0) {
                return res.status(404).send({ success: false, message: "No deposit transactions found." });
            }
            return res.send({
                success: true,
                message: "Deposit transactions fetched successfully.",
                data: transactions
            });
        } catch (e) {
            console.error(e);
            return res.status(500).send({
                success: false,
                message: "Something went wrong while fetching deposit transactions."
            });
        }
    }
}

module.exports = new DepositController();
