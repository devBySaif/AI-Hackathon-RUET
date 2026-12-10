const express = require('express');
const { decide } = require('../controllers/eventController');

const router = express.Router();

router.post('/decide', decide);

module.exports = router;
