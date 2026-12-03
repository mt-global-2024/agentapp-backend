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
}

module.exports = new UtilsController();
