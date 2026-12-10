# RUET Byte City — Night Watch

## Run locally

1. Put your MongoDB Atlas URI in `.env`.
2. Run `npm run dev`.
3. Open `http://localhost:5000/health` — it should return `{ "status": "ok" }`.

## Test with Postman

Send `POST http://localhost:5000/decide` with `Content-Type: application/json`.
Use the same `session_id` for every event in a session and send events in sequence.

First, create a session:

```json
{
  "session_id": "POSTMAN-TEST-01",
  "seq": 1,
  "type": "SESSION_START",
  "ts": "2026-12-10T22:30:00+06:00",
  "received_at": "2026-12-10T22:30:00+06:00",
  "config": {
    "night_start": "2026-12-10T22:30:00+06:00",
    "night_end": "2026-12-11T04:00:00+06:00",
    "hold_capacity_per_hour": 5,
    "gap_timeout_ms": 1500,
    "accounts": [{ "account_id": "A-1", "customer_id": "C-1", "balance": 50000 }],
    "rules": {
      "version": "R-1",
      "default": { "decision": "APPROVE", "reason": "NONE" },
      "rules": []
    }
  }
}
```

Then send a transfer as `seq: 2`:

```json
{
  "session_id": "POSTMAN-TEST-01",
  "seq": 2,
  "type": "TRANSFER",
  "ts": "2026-12-10T23:00:00+06:00",
  "received_at": "2026-12-10T23:00:01+06:00",
  "customer": {
    "id": "C-1",
    "segment": "SALARIED",
    "age_band": "26-35",
    "avg_monthly_out": 30000,
    "home_geo": "Dhaka",
    "account_age_days": 365,
    "last_active_days": 1
  },
  "account_id": "A-1",
  "amount": 1000,
  "rail": "NPSB",
  "device_id": "D-1",
  "geo": "Dhaka",
  "counterparty": {
    "account_id": "PAYEE-1",
    "bank": "Example Bank",
    "name": "Example Payee",
    "first_seen": null
  }
}
```

With the empty ruleset, the transfer should be approved and the response should show `balance_after: 49000`. Use a new `session_id` for a fresh test; `npm test` runs the MongoDB-backed integration and rule-engine tests.
