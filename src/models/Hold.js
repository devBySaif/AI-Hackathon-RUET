const mongoose = require('mongoose');
const holdSchema = new mongoose.Schema({ sessionId: { type: String, required: true, index: true }, seq: { type: Number, required: true }, accountId: { type: String, required: true }, amount: { type: Number, required: true, min: 0 }, ts: { type: Date, required: true }, internalRecipientAccountId: { type: String, default: null }, status: { type: String, enum: ['PENDING', 'RELEASED', 'CONFIRMED'], default: 'PENDING' } }, { timestamps: true, versionKey: false });
holdSchema.index({ sessionId: 1, seq: 1 }, { unique: true });
module.exports = mongoose.model('Hold', holdSchema);
