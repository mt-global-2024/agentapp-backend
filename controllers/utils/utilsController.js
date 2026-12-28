const utilsService = require('../../services/utils/utilsService');

class UtilsController {
    async getActiveCounts(req, res) {
        const bankId = req.bankId;
        const employeeId = req.uid;
        try {
            const counts = await utilsService.getActiveCounts(bankId, employeeId);
            res.send({
                message: 'success',
                ...counts
            });
        } catch (e) {
            console.error('Error fetching active counts:', e);
            res.send({ message: 'request rejected' });
        }
    }

    async getBankAccounts(req, res) {
        const bankId = req.bankId;
        try {
            const accounts = await utilsService.getBankAccounts(bankId);
            res.send({
                success: true,
                data: accounts
            });
        } catch (e) {
            console.error('Error fetching bank accounts:', e);
            res.status(500).send({ success: false, message: 'Failed to fetch bank accounts' });
        }
    }
}

module.exports = new UtilsController();
