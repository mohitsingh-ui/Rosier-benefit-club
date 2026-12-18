# Rosier Club — Members Portal

An internal web portal for the Rosier Foods team. It replaces searching Shopify by hand: it pulls everyone who bought the **Rosier Club Membership** straight from Shopify and shows, in one place:

- **Every member**: name, email, phone, city, Shopify customer ID, plan (3 / 6 / 12 months), membership product ID, how many memberships they bought, start and expiry date, active / expiring / expired
- **Date of birth & birthdays**: filters for *today / next 7 days / next 30 days / this month / DOB missing*. Upcoming birthdays are highlighted and the team clicks **Mark birthday gift given** (one per member per year, so nobody gets two)
- **Orders**: order count, every order with its line items, total spend, last order date, with links into Shopify admin
- **Free ghee rewards**: 1 × 1L ghee jar for every ₹10,000 spent (₹20,000 → 2 jars, ₹30,000 → 3 jars…). The portal shows jars earned, given and pending, progress to the next jar, and filters for ≥ ₹10k / ≥ ₹20k / ≥ ₹30k. The team clicks **Mark ghee given** and notes the order it went with
- **Requests**: raise any membership request (renewal, refund, delivery, ghee, birthday, update details…), assign status, comment, close
- **Logins**: each team member gets a login ID and password. *Staff* can use everything above; *Admins* can also connect Shopify, change the reward rules and manage logins
- **CSV export** of all members

No build step: Node.js + Express on the server, plain HTML/CSS/JS in the browser, PostgreSQL for storage.

---

## 1. Put the code on GitHub

1. Create a new **private** repository on GitHub, e.g. `rosier-members-portal`.
2. Upload the contents of this folder (drag-and-drop on GitHub's “uploading an existing file” page works), or from a terminal:

   ```bash
   cd rosier-members-portal
   git init && git add . && git commit -m "Rosier members portal"
   git branch -M main
   git remote add origin https://github.com/<your-account>/rosier-members-portal.git
   git push -u origin main
   ```

> GitHub only stores the code. GitHub Pages **can't** run this portal, because it needs a server and a database. Use Render (below) or any Node host; it deploys straight from your GitHub repo and redeploys on every push.

## 2. Go live on Render (recommended, about 10 minutes)

1. Sign up at **render.com** with your GitHub account.
2. **New → Blueprint** → choose the `rosier-members-portal` repo. Render reads `render.yaml` and creates:
   - a web service (Node), Singapore region
   - a PostgreSQL database, connected automatically through `DATABASE_URL`
3. When asked, type an **ADMIN_PASSWORD** (your first login's password). `APP_SECRET` is generated for you.
4. Click **Apply**. After the build you get a URL like `https://rosier-members-portal.onrender.com`.
5. Log in with **admin** and the password from step 3. Then use *Change password* (bottom-left) if you like.

Cost: Render's Starter web service plus the smallest Postgres is roughly US $7 + $6 a month. Check render.com/pricing for current prices. Avoid the free web plan for production: it sleeps when idle and stops the automatic sync.

**Other hosts** (Railway, DigitalOcean App Platform, a VPS with Docker) work too: run `npm start` (or the included `Dockerfile`) and set the environment variables from `.env.example`. Use PostgreSQL in production. Without `DATABASE_URL` the portal stores data in `data/db.json`, which most cloud hosts wipe on every deploy.

## 3. Your own web address

You don't need to buy a new domain. Use a sub-domain of the one you already own, e.g. **members.rosierfoods.com**:

1. Render → your service → **Settings → Custom Domains → Add** `members.rosierfoods.com`.
2. Render shows a **CNAME** target (like `rosier-members-portal.onrender.com`).
3. Where your domain's DNS is managed (GoDaddy, Cloudflare, Hostinger… wherever rosierfoods.com was bought), add a record:
   `Type: CNAME · Name: members · Value: <the Render target>`
4. Wait for Render to show **Verified**. HTTPS is issued automatically.

This doesn't touch the Shopify store at rosierfoods.com; only the `members.` sub-domain points to the portal. If you'd still rather buy a separate domain, buy it at any registrar and add it the same way.

## 4. Connect Shopify

Shopify changed this in January 2026: new apps are made in the **Dev Dashboard** and give a **Client ID + Client secret** instead of a permanent `shpat_` token. The portal handles both.

1. Shopify admin → **Settings → Apps → Develop apps** → open the **Dev Dashboard** → **Create app** (name it “Rosier Members Portal”).
2. Access scopes: `read_customers`, `read_orders`, `read_all_orders`, `read_products`. Release the version.
   - `read_all_orders` lets the portal read orders older than 60 days. Shopify may ask you to request it on the app's page.
3. **Install** the app on the Rosier store.
4. Copy the **Client ID** and **Client secret**.
5. In the portal: **Admin → Shopify connection** → store domain (`yourstore.myshopify.com`), paste the ID and secret → **Save** → **Test connection** → **Sync members now**.

The secret is stored encrypted (AES-256-GCM, keyed by `APP_SECRET`). Auto-sync runs every 6 hours by default; change it on the same page.

### How members are detected
- Any non-cancelled order with a line item from the product **`rosier-club-membership`** (the handle in your product URL), plus any extra product IDs you list, plus any line item whose title contains “club membership” (catches deleted or renamed products).
- Plan length comes from the variant name (“3 Months”, “6 Months”, “12 Months”), which gives the expiry date.
- Set **Read orders from** (Admin → Membership & rewards) to the date the membership launched.

### Where the date of birth comes from (first match wins)
1. A DOB typed on the member's page in the portal
2. A customer metafield: `facts.birth_date`, `custom.date_of_birth`, `custom.dob`, `custom.birthday` (editable list)
3. A field on the membership order, e.g. a product option or cart attribute named “Date of Birth” / “DOB”
4. “DOB: …” written in the Shopify customer note

If the membership product page doesn't ask for DOB yet, add a **Date of birth** field to it (a product option / line-item property, or a customer metafield via a form app). New members' birthdays then fill in automatically. Existing members can be typed in on their page.

### Reward rule (Admin → Membership & rewards)
- **Spend per free jar**: ₹10,000 by default. Your website currently says “free 1L ghee on an order above ₹15,000”, so pick the rule you actually want and make the website and the portal match.
- **Which orders count**: since they first joined (default) / only while membership is active / all orders.
- Option to exclude the membership fee itself, and an optional max jars per member.
- Spend uses each order's current total after refunds. Cancelled orders don't count.

## 5. Run on your own computer (optional)

```bash
npm install
cp .env.example .env        # set ADMIN_PASSWORD
npm run start:local         # http://localhost:3000
```

Without `DATABASE_URL` it saves to `data/db.json`. **Admin → Demo data** loads 36 sample members so you can try everything before connecting Shopify.

## Security notes
- Passwords are hashed with bcrypt; logins use an HTTP-only cookie that lasts 12 hours; repeated wrong passwords are throttled.
- The portal is read-only towards Shopify. It never changes orders or customers.
- The page tells search engines not to index it. Keep the GitHub repo private.
- It holds customer personal data (names, phones, DOB). Only give logins to staff who need them, and disable logins when people leave.

## Project layout
```
server/index.js     routes, settings, auto-sync timer
server/shopify.js   Shopify GraphQL client, token exchange, membership sync
server/compute.js   plan/expiry, spend, ghee jars, birthday logic
server/auth.js      logins
server/db.js        PostgreSQL (or local JSON file) storage
server/demo.js      sample data
public/             the web app (index.html, app.js, styles.css)
render.yaml         Render blueprint · Dockerfile for other hosts
```
