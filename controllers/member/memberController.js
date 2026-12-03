const memberService = require('../../services/member/memberService');
const { getISTISOString } = require('../../routes/helper/dateHelper');

class MemberController {
    /**
     * Retrieves all members associated with the bank.
     */
    async viewMembers(req, res) {
        const bankId = req.bankId;

        try {
            const members = await memberService.viewMembers(bankId);

            if (members.length === 0) {
                return res.status(404).send({ error: 'No members found.' });
            }

            return res.status(200).send({
                success: 'Successfully fetched member details',
                data: members
            });
        } catch (e) {
            console.error('Error fetching members:', e);
            return res.status(500).send({ message: 'Internal Server Error. Could not fetch members.' });
        }
    }

    /**
     * Retrieves lightweight member list (id, name, guardian, phone, active).
     */
    async viewMembersList(req, res) {
        const bankId = req.bankId;
        const employeeUid = req.uid;

        try {
            const members = await memberService.viewMembersList(bankId, employeeUid);

            if (members.length === 0) {
                return res.status(404).send({ error: 'No members found.' });
            }

            return res.status(200).send({
                success: 'Successfully fetched members list',
                data: members
            });
        } catch (e) {
            console.error('Error fetching members list:', e);
            return res.status(500).send({ message: 'Internal Server Error. Could not fetch members list.' });
        }
    }

    /**
     * Retrieves full details of a single member by memberId.
     */
    async viewMemberDetails(req, res) {
        const bankId = req.bankId;
        const { memberId } = req.body;

        if (!memberId) {
            return res.status(400).send({ message: 'memberId is required.' });
        }

        try {
            const member = await memberService.getMemberDetails(bankId, memberId);

            if (!member) {
                return res.status(404).send({ error: 'Member not found.' });
            }

            return res.status(200).send({
                success: 'Successfully fetched member details',
                data: member
            });
        } catch (e) {
            console.error('Error fetching member details:', e);
            return res.status(500).send({ message: 'Internal Server Error. Could not fetch member details.' });
        }
    }

    /**
     * Registers a new member under the bank organization.
     */
    async addNewMember(req, res) {
        const bankId = req.bankId;

        try {
            // 1. Check for duplicate Aadhar card
            if (req.body.aadhar) {
                const isDuplicate = await memberService.isAadharDuplicate(bankId, req.body.aadhar);
                if (isDuplicate) {
                    return res.status(400).send({ message: 'Aadhar card already exists' });
                }
            }

            // 2. Check for duplicate PAN card
            if (req.body.pan) {
                const isDuplicate = await memberService.isPanDuplicate(bankId, req.body.pan);
                if (isDuplicate) {
                    return res.status(400).send({ message: 'PAN card already exists' });
                }
            }

            // 3. Check for duplicate Phone number
            if (req.body.phone) {
                const isDuplicate = await memberService.isPhoneDuplicate(bankId, req.body.phone);
                if (isDuplicate) {
                    return res.status(400).send({ message: 'Phone number already exists' });
                }
            }

            // 4. Remove security parameters from payload body
            const { cstAuthKey, cstAuthToken, ...filteredBody } = req.body;

            // 5. Delegate member write transaction to service layer
            const kycId = await memberService.addNewMember(bankId, filteredBody, req);

            return res.status(200).send({
                message: 'Successfully added new member with ID: ' + kycId,
            });
        } catch (e) {
            console.error('Add member failed:', e);
            return res.status(500).send({ message: 'Internal Server Error: ' + e.message });
        }
    }

    /**
     * Updates an existing member profile info.
     */
    async updateMember(req, res) {
        const bankId = req.bankId;
        const { kycId } = req.body;

        if (!kycId) {
            return res.status(400).send({ message: 'kycId is required to update a member.' });
        }

        try {
            const memberRef = await memberService.getMember(bankId, kycId);
            const memberSnap = await memberRef.get();

            if (!memberSnap.exists) {
                return res.status(404).send({ message: 'Member not found.' });
            }

            // Clean security keys
            const { cstAuthKey, cstAuthToken, ...updateBody } = req.body;

            const updatedData = {
                ...updateBody,
                createdFor: req.body.uid || '',
                selectedUserId: req.body.userId || '',
                updatedAt: getISTISOString(),
                updatedBy: req.body.uid || 'system',
            };

            await memberRef.update(updatedData);

            return res.status(200).send({
                message: 'Successfully updated KYC for member with ID: ' + kycId,
            });
        } catch (e) {
            console.error('Update member failed:', e);
            return res.status(500).send({ message: 'Internal Server Error. Failed to update member' });
        }
    }
}

module.exports = new MemberController();
