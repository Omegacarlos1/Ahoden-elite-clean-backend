# M12 manual Postman requests (create by hand)

Use your `Ahoden-elite-backend` collection. Set `baseUrl=http://127.0.0.1:3000`, `customerToken`, `otherCustomerToken`, `addressId`, and `serviceId` in a **local** Postman environment. Apply migration 013 before testing. Keep email delivery disabled during these checks. Use `Authorization: Bearer {{customerToken}}` and `Content-Type: application/json` for customer JSON requests.

Run these only against the local development database. Replace the sample dates with a future configured service slot. A slot listed by availability is advisory; quote and booking creation recheck it.

## Customer → Auth

### Edit my display name - 200

- `PATCH {{baseUrl}}/api/v1/auth/me`
- Body: `{ "displayName": "Updated Test Customer" }`
- Expect `200` and `user.displayName` equal to `Updated Test Customer`. Existing `GET /auth/me` should show the new name.

### Reject role change through profile - 400

- Same URL and token; body `{ "role": "owner" }`.
- Expect `400`; `GET /auth/me` must still show role `customer`.

### Profile edit without token - 401

- Same request with **No Auth**. Expect `401`.

## Customer → Addresses

Use a disposable address created by your existing `POST /addresses` request. Save its `data.id` as `addressId`.

### Edit my address - 200

- `PATCH {{baseUrl}}/api/v1/addresses/{{addressId}}`
- Body: `{ "label": "Updated Home", "addressLine1": "24 Test Road", "locality": "Oyarifa", "region": "Greater Accra" }`
- Expect `200`. Existing `GET /addresses` should show the changed address. Old quote and booking snapshots are unaffected.

### Another customer cannot edit address - 404

- Same request with `Bearer {{otherCustomerToken}}`. Expect `404`.

### Reject unknown address field - 400

- Same request with your token; body `{ "customerUserId": "another-user" }`. Expect `400`.

### Delete my address - 204

- `DELETE {{baseUrl}}/api/v1/addresses/{{addressId}}` with your token and no body.
- Expect `204`. Existing `GET /addresses` should omit it. Run this **after** availability and quote tests that use the address.

### Another customer cannot delete address - 404

- Use `Bearer {{otherCustomerToken}}` against another disposable address belonging to the first customer. Expect `404`.

## Customer → Quotes

### List appointment availability - 200

- `GET {{baseUrl}}/api/v1/appointments/availability?serviceId={{serviceId}}&addressId={{addressId}}&from={{from}}&to={{to}}`
- Use ISO UTC date-times, for example a two-day range around a future configured capacity slot; `to` must be later than `from` and at most 31 days after it.
- Expect `200` with `data` as an array. A configured free slot includes `startsAt`, `endsAt`, `startsAtBusinessTime`, and `capacityRemaining`. An empty array can be valid if no slots are free.

### Another customer cannot search my address - 404

- Same URL with `Bearer {{otherCustomerToken}}`. Expect `404`.

### Reject invalid availability range - 400

- Same URL with `to` earlier than `from`. Expect `400`.

## Customer → Notifications

Create this new folder under `Customer`.

### List my notifications - 200

- `GET {{baseUrl}}/api/v1/notifications?limit=20&offset=0`
- Expect `200`, `data` array, and `meta`. Creating a fresh booking should add a `booking.created` notification for that customer.

### Notifications without token - 401

- Same URL with **No Auth**. Expect `401`.

### Reject excessive page size - 400

- Same URL and customer token with `limit=101`. Expect `400`.

## Public → Contact

Create this new folder under `Public`.

### Submit contact form - 202

- `POST {{baseUrl}}/api/v1/contact`, **No Auth**.
- Body: `{ "name": "Local Test Visitor", "email": "visitor@example.test", "subject": "Service question", "message": "Please tell me about cleaning availability." }`
- Expect `202`, `data.id`, and `data.status: "received"`. This means stored, not email delivered.

### Reject invalid contact email - 400

- Same URL and body, but set `email` to `invalid`. Expect `400`.

### Rate limit contact submissions - 429

- In an isolated local session, send more than five valid contact submissions within 15 minutes from one client. Expect a later request to return `429`. This creates test records; do not use a real customer address.

## Customer → Bookings

The existing `POST /bookings/{bookingId}/reschedule` is implemented. It requires a new owned quote, eligible booking state, policy window, and free capacity. Use a disposable booking.

### Reschedule my booking - 200

- First create a second quote for a different free slot and save its ID as `newQuoteId`.
- `POST {{baseUrl}}/api/v1/bookings/{{bookingId}}/reschedule` with customer Bearer token.
- Body: `{ "quoteId": "{{newQuoteId}}", "reason": "Customer requested another time" }`.
- Expect `200`. Read the booking and check its start time and `rescheduleCount`.

### Another customer cannot reschedule my booking - 404

- Same URL with `Bearer {{otherCustomerToken}}` and a quote owned by that other customer. Expect `404`.

### Reject invalid reschedule quote - 400

- Same URL with customer token; body `{ "quoteId": "not-a-uuid", "reason": "Customer requested another time" }`. Expect `400`.

## Delivery verification

The Resend adapter and retry worker are implemented but disabled by default. Use a dedicated test inbox and verified sender domain before enabling them in local development. A `202` contact response and a notification list `200` do not prove email delivery. Do not use real customer addresses during testing.
