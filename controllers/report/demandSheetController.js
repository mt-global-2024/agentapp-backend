const demandSheetService = require('../../services/report/demandSheetService');
const { getSystemDate } = require('../../routes/helper/dateHelper');

class DemandSheetController {
    /**
     * POST /report/demand-sheet
     * Fetches demand sheet for the authenticated agent.
     */
    async getDemandSheet(req, res) {
        const bankId = req.bankId;
        const agentId = req.uid;
        const { date, type, loanType } = req.body;

        if (!agentId) {
            return res.status(400).send({
                success: false,
                message: 'Agent identifier (uid) is required.'
            });
        }

        const targetDate = date || getSystemDate();
        const targetType = type || 'loan';

        try {
            const result = await demandSheetService.getDemandSheet(
                bankId,
                agentId,
                targetDate,
                targetType,
                loanType
            );

            return res.status(200).send(result);
        } catch (error) {
            console.error('DemandSheetController Error:', error);
            return res.status(500).send({
                success: false,
                message: 'Failed to fetch demand sheet: ' + error.message,
                summary: {
                    totalAccounts: 0,
                    dueAccounts: 0,
                    overdueAccounts: 0,
                    todayDemand: 0,
                    overdueAmount: 0,
                    totalCollectable: 0
                },
                details: []
            });
        }
    }
}

module.exports = new DemandSheetController();
