const { decide: processEvent } = require('../services/sequenceService');

async function decide(req, res, next) {
  try {
    const result = await processEvent(req.body);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

module.exports = { decide };
