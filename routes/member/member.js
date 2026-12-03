const express = require('express');
const router = express.Router();
const memberController = require('../../controllers/member/memberController');

router.post('/view-members', (req, res) => memberController.viewMembers(req, res));
router.post('/view-members-list', (req, res) => memberController.viewMembersList(req, res));
router.post('/view-member-details', (req, res) => memberController.viewMemberDetails(req, res));
router.post('/add-new-member', (req, res) => memberController.addNewMember(req, res));
router.post('/update-member', (req, res) => memberController.updateMember(req, res));

module.exports = router;
