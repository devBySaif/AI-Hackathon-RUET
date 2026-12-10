const mongoose = require('mongoose');
const fraudPayeeSchema = new mongoose.Schema({ sessionId: { type: String, required: true }, accountId: { type: String, required: true } }, { timestamps: true, versionKey: false });
fraudPayeeSchema.index({ sessionId: 1, accountId: 1 }, { unique: true });
module.exports = mongoose.model('FraudPayee', fraudPayeeSchema);
