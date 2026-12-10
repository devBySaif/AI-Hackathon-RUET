const mongoose = require('mongoose');
const accountSchema = new mongoose.Schema({ sessionId: { type: String, required: true, index: true }, accountId: { type: String, required: true }, customerId: { type: String, required: true, index: true }, balance: { type: Number, required: true, min: 0 }, frozen: { type: Boolean, default: false } }, { timestamps: true, versionKey: false });
accountSchema.index({ sessionId: 1, accountId: 1 }, { unique: true });
module.exports = mongoose.model('Account', accountSchema);
