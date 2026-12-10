const mongoose = require('mongoose');
const eventSchema = new mongoose.Schema({ sessionId: { type: String, required: true, index: true }, seq: { type: Number, required: true }, type: { type: String, required: true, index: true }, ts: { type: Date, required: true, index: true }, receivedAt: { type: Date, required: true }, customerId: { type: String, default: null, index: true }, accountId: { type: String, default: null, index: true }, body: { type: mongoose.Schema.Types.Mixed, required: true }, response: { type: mongoose.Schema.Types.Mixed, required: true } }, { timestamps: true, versionKey: false });
eventSchema.index({ sessionId: 1, seq: 1 }, { unique: true });
eventSchema.index({ sessionId: 1, customerId: 1, ts: 1 });
module.exports = mongoose.model('Event', eventSchema);
