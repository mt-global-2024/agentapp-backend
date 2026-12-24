const express = require('express');
const router = express.Router();
const memberController = require('../../controllers/member/memberController');

router.post('/view-members', (req, res) => memberController.viewMembers(req, res));
router.post('/view-members-list', (req, res) => memberController.viewMembersList(req, res));
router.post('/view-member-details', (req, res) => memberController.viewMemberDetails(req, res));
router.post('/add-new-member', (req, res) => memberController.addNewMember(req, res));
router.post('/update-member', (req, res) => memberController.updateMember(req, res));
router.post('/view-groups', (req, res) => memberController.viewGroups(req, res));
router.post('/view-group-details', (req, res) => memberController.viewGroupDetails(req, res));
router.post('/add-group', (req, res) => memberController.addGroup(req, res));
router.post('/add-group-member', (req, res) => memberController.addGroupMember(req, res));
router.post('/remove-group-member', (req, res) => memberController.removeGroupMember(req, res));
router.post('/get-dynamic-fields', (req, res) => memberController.getDynamicFields(req, res));

module.exports = router;
