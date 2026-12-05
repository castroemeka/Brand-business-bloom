# Velvet Bloom — full-stack clothing store

Node.js + Express backend, storefront, admin dashboard, Paystack payments, order emails.

## Run it
1. Install Node.js 18+ from nodejs.org
2. In this folder: `npm install`
3. Copy `.env.example` to `.env` and set at least `ADMIN_PASSWORD` and `SESSION_SECRET`
4. `npm start`  →  shop at http://localhost:3000, admin at http://localhost:3000/admin

## Payments
- **No `PAYSTACK_SECRET_KEY`** = demo mode: checkout marks the order paid without charging anyone (good for testing).
- **With a Paystack key** (paystack.com → Settings → API Keys, start with `sk_test_…`): customers are sent to Paystack, then back to the shop, and the server re-verifies the payment and amount before confirming.
- In the Paystack dashboard set the webhook URL to `https://YOUR-DOMAIN/api/webhook` (extra safety if a customer closes the tab).
- Prices are always recalculated on the server from your product list, so customers can't change them.

## Notifications
Set the SMTP_* values (Gmail app password, Brevo, Zoho, etc.). The customer gets an email when payment succeeds and when you mark the order Processing / Shipped / Delivered; you get an email for each new paid order. Without SMTP, emails are printed in the console. Customers also see in-site notifications (bell icon) as you update their order.

## Going live
- Host on Render, Railway, a VPS or similar; set `BASE_URL` to your https domain; keep the `data/` and `public/uploads/` folders on a persistent disk.
- Products and orders are stored in `data/db.json`. When you grow, swap this for SQLite or Postgres in `server.js`.
- Put it behind HTTPS (needed for the secure admin cookie), and back up `data/` regularly.

## Files
`server.js` API · `public/index.html` shop · `public/admin.html` dashboard · `data/seed.json` 12 starter products
