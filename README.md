# Prince B WCM API

Separate Node.js 22+ / Express / PostgreSQL service for Prince B Realty Consult.
The static public site and staff UI belong to JayDeladem/prince-b-realty-consult;
this repository serves only the API. It does not serve an admin HTML folder.

## Deployment and cross-site staff sessions

Deploy this service before the website frontend update. Render settings:

- Build: `npm ci`; start: `npm start`.
- `NODE_ENV=production`
- `DATABASE_URL`: existing Aiven connection string; keep it secret.
- `SESSION_SECRET`: existing random secret of at least 32 characters.
- `PUBLIC_API_URL=https://prince-b-wcm-backend.onrender.com` (origin only).
- `PUBLIC_SITE_URL=https://jaydeladem.github.io/prince-b-realty-consult/`
- `CORS_ORIGINS=https://jaydeladem.github.io,http://127.0.0.1:8765,http://127.0.0.1:5500`
- `CURRENCYAPI_KEY`: server-side key from a CurrencyAPI plan that permits commercial use.
- `PORT` is supplied by Render.

The exact CORS origin has no project path. Credentialed GET/POST/PATCH/DELETE
requests allow Content-Type and X-CSRF-Token. Production cookies are HttpOnly,
Secure, SameSite=None and Partitioned, with an eight-hour expiry. Express trusts
one reverse proxy for HTTPS detection. The session remains in PostgreSQL; all
admin writes still require authentication, role authorization and a session-bound
CSRF token. Sign-out clears the same cookie attributes. No bearer token is stored
in browser localStorage. Never use wildcard origins with credentials.

The staff UI is https://jaydeladem.github.io/prince-b-realty-consult/admin/index.html.
Browsers that support partitioned cookies can retain this cross-site session;
browsers that block it may need an explicit site exception. The frontend verifies
cookie continuity and reports blocked sessions. Do not weaken CSRF or authentication
to bypass browser policy. A same-site custom domain/reverse proxy is the durable
alternative for browsers that disallow all cross-site cookies.

Services and property videos require migrations `004_services.sql` and
`005_media_video_support.sql`. After deploying this version, run
`npm run migrate` and then `npm run seed` once to create the services table and
import the seven current services. Seeding is insert-only; it will not overwrite
staff edits. Do not recreate the existing staff account.

Property videos accept MP4 and WebM, up to 50 MB each and five per property.
Video files are stored in PostgreSQL and served only while their property is
published; the upload limits help control database storage growth.
Properties can be marked for sale or rent; existing records default to sale.

## Public exchange-rate endpoint

`GET /api/v1/exchange-rates/ghs-usd` returns
```json
{
  "base": "GHS",
  "quote": "USD",
  "rate": 0.08,
  "asOf": "...",
  "fetchedAt": "...",
  "source": "currencyapi.com",
  "stale": false
}
```
`rate` is USD per 1 GHS. `asOf` is CurrencyAPI's `meta.last_updated_at` value,
or `null` when the provider omits it; `fetchedAt` is the backend's successful
fetch time. The public route uses the existing `/api/v1` CORS configuration.

The backend calls CurrencyAPI's documented `GET /v3/latest` endpoint with
`base_currency=GHS` and `currencies=USD`, authenticating through the `apikey`
header. Its latest-rate response provides `meta.last_updated_at` and the
requested currency value. See
[latest rates](https://currencyapi.com/docs/latest/),
[authentication](https://currencyapi.com/docs/authentication/) and
[supported currencies](https://currencyapi.com/docs/currencies/).

Rates are cached in memory per Render instance for 24 hours; simultaneous
refreshes share one provider request, which times out after five seconds. If a
refresh fails, the last successful rate is served with `stale: true` for up to
seven days from its provider effective time (or backend fetch time when that
timestamp is missing). Failed refreshes are retried no more than once every
five minutes. With no usable cached rate, the endpoint responds with HTTP 503.
The exchange-rate integration is isolated from property routes, which continue
serving GHS prices without contacting the provider.

Set `CURRENCYAPI_KEY` in Render to a key on a plan that permits commercial use.
CurrencyAPI documents its free plan as personal/non-commercial, so it is not
suitable for this real-estate service. Choose a commercial plan with quota for
at least one daily refresh per running Render instance, plus retries during an
outage. Do not expose the key in the frontend or commit it. The exchange rate
is for display only: stored listing prices, property API amounts, and admin
price values remain in GHS.

## Local setup

```powershell
npm.cmd ci
Copy-Item .env.example .env
# Edit DATABASE_URL and SESSION_SECRET. Use a local PostgreSQL database for development.
# Set CURRENCYAPI_KEY to enable exchange-rate lookups.
# Set PUBLIC_API_URL=http://127.0.0.1:3000 locally, NODE_ENV=development.
npm.cmd run migrate
npm.cmd run seed
npm.cmd start
```

Migrations are in src/db/migrations; approved seed snapshots are in src/db/seeds.
`npm run seed:faqs` imports the 43 original FAQs without overwriting staff edits
or recreating deliberately deleted FAQs; retain faq_seed_records in backups.
Use the admin UI for ongoing content changes. Public endpoints expose published
records only, in display order. Slugs and FAQ IDs remain stable after editing.
Media uploads are validated and stored in PostgreSQL, surviving redeploys.

For a new installation only, set ADMIN_EMAIL and ADMIN_PASSWORD in a private shell,
run `npm run admin:create`, then remove ADMIN_PASSWORD. Passwords are hashed.
Existing super admins manage accounts and view audit logs through the staff UI.

## Endpoints

All routes use /api/v1:

- GET /health
- GET /properties, /properties/:slug, /gallery, /faqs, /services, /exchange-rates/ghs-usd
- GET /auth/session (session and CSRF token), POST /auth/sign-in, /auth/sign-out
- GET/POST /admin/properties, /admin/gallery, /admin/faqs, /admin/services
- GET/PATCH/DELETE /admin/properties/:id, /admin/gallery/:id, /admin/faqs/:id, /admin/services/:id
- Authenticated POST /admin/media and /admin/media/videos; public GET /media/:id for published media
- Super-admin account management under /admin/users and read-only /admin/logs

The separate Python chatbot can consume
https://prince-b-wcm-backend.onrender.com/api/v1/properties and /api/v1/faqs.
Its configuration and deployment remain in its own repository.

## Public property contract for website builds

The existing API supplies the property-page data; no SEO-specific endpoint or
database migration is needed. Use the API origin configured for the deployment
(currently `https://prince-b-wcm-backend.onrender.com`):

- `GET /api/v1/properties`: HTTP 200 with a bare JSON array of **all** published
  properties, ordered by `sort_order`, then `id`. There is no pagination, page
  size, envelope, total count or next-page token. An empty collection is `[]`.
- `GET /api/v1/properties/:slug`: HTTP 200 with one property object using the
  same fields as a list item. URL-encode the slug as a path segment. Unknown,
  draft, unpublished or deleted properties return HTTP 404 with
  `{"error":"Content not found."}`.

Both endpoints are public GETs and need no staff session or CSRF token.
For a complete build, fetch `/api/v1/properties` once **without filters** and
iterate the array; the list already contains the detail data. Optional filters
are `featured=true`, `category=house|apartment|land` (matches `property_type`)
and `q` (case-insensitive title/display-location substring). Combining them
narrows the results. `page` and `limit` are ignored; do not loop over pages.
Treat a non-200 response as a build failure rather than an empty collection.

| Page data | Existing response field |
| --- | --- |
| Title | `title` |
| Permanent route identifier | `slug` (unique; title edits do not change it) |
| Description | `description` |
| Location | `location`; use `display_location` for the fuller display label |
| Property type | `property_type`: `house`, `apartment` or `land` |
| Primary image | `images[0]` (absolute URL; at least one image is required) |
| Image alternative text | `image_alts[0]` when supplied; otherwise derive from title |
| Last modification | `updated_at` (ISO 8601 timestamp, suitable for sitemap lastmod) |

Response shape: a list is `[property, ...]`; detail is `property`. Representative
property object (timestamps and URLs are illustrative):

```json
{
  "id": "house-1",
  "slug": "house-1",
  "title": "Modern 3-Bedroom House",
  "description": "A modern three-bedroom house with spacious rooms.",
  "location": "East Legon",
  "display_location": "East Legon, Accra, Ghana",
  "property_type": "house",
  "listing_type": "sale",
  "bedrooms": 3,
  "bathrooms": null,
  "price_ghs": 850000,
  "price": "GHS 850,000",
  "status": "active",
  "features": ["3 Bedrooms", "Parking space"],
  "images": ["https://jaydeladem.github.io/prince-b-realty-consult/images/hse2.avif"],
  "image_alts": ["Modern three-bedroom house"],
  "videos": [],
  "area_sqft": 1600,
  "plot_dimensions": null,
  "featured": true,
  "publication_status": "published",
  "sort_order": 0,
  "created_at": "2026-01-01T00:00:00.000Z",
  "updated_at": "2026-01-02T00:00:00.000Z",
  "url": "https://jaydeladem.github.io/prince-b-realty-consult/property-details.html?id=house-1"
}
```

`listing_type` is `sale|rent` (older records default to `sale`); `videos` defaults
to `[]`. Numeric details can be null, and `image_alts` can be empty.
`status` is the marketing availability (`active|sold|reserved|unavailable|unknown`),
separate from publication: a published sold listing is still returned.
`url` retains the existing website detail URL for website/chatbot compatibility.
The website should use `slug` to construct any new page routes and canonical URLs.

Only rows with `publication_status='published'` are selected for either public
endpoint, including requests made with a staff session. Existing public metadata
(`id`, `publication_status`, `sort_order`, `created_at`, `updated_at`) is retained
for compatibility. Property writes accept only the strict property schema;
staff accounts, password hashes, sessions, audit logs and upload ownership data
are not part of property responses. Slug changes are rejected with HTTP 400;
`updated_at` changes on each successful property update. SEO tags, canonical
routes and sitemap generation belong in the website repository.

## Verification

```powershell
# Dedicated disposable PostgreSQL DB only; its name must end in _test.
$env:TEST_DATABASE_URL='postgresql://USER:PASSWORD@127.0.0.1:5432/prince_b_wcm_test'
npm.cmd test
```

Backend tests run real migrations, persistence, auth/CSRF, publication lifecycles,
roles, media visibility, FAQ import history and production cookie/CORS contracts.
They never use DATABASE_URL for fixture resets. Static frontend DOM tests live
in the website repository and no longer require this backend folder alongside it.
HTTP tests cannot prove browser cookie acceptance. After deployment, sign in from
the GitHub Pages UI, refresh, publish and edit a test item, verify public refresh,
unpublish/delete it, and sign out in the browsers staff actually use.

## Direct contact email (Google OAuth / Render)

`POST /api/v1/contact` accepts JSON `{name, phone, email, message}`. All fields
are required and trimmed: name 100, phone 40, email 254, message 5000 characters.
Names/emails reject header control characters; phone requires at least seven digits.
Unknown fields are rejected. The recipient comes only from backend `CONTACT_EMAIL_TO` (required; no fallback);
visitor email is Reply-To, never From. A 200 `{success:true}` means Gmail accepted
the request, not proof of inbox delivery. Validation returns 400, rate limiting
429 (Retry-After header), and configuration/provider failures 503. No visitor or
Google credential/provider error payloads are logged by this integration.

Each IP may make five attempts per 15 minutes, including invalid/failed attempts.
The limiter is in memory per process and resets on restart. Keep one Render
instance or replace it with a shared limiter before scaling horizontally. Render
uses the existing one-proxy trust setting; verify client IP forwarding when changing
hosting/proxies. The existing CORS allowlist already includes the deployed website
origin `https://jaydeladem.github.io` (no repository path). Contact requests omit
cookies and do not require a staff session. Origin checks are not bot protection.

### Authorize the sender once

1. Choose a Google mailbox with Gmail enabled. Use that exact address for GMAIL_FROM;
   do not use the visitor address or an unconfigured alias.
2. In Google Cloud create/select a project and enable Gmail API. Configure Google
   Auth Platform consent branding/audience and request only
   `https://www.googleapis.com/auth/gmail.send` in Data Access. For a Workspace-only
   deployment use Internal where eligible. For External, add the sender as a test
   user during setup, then complete production publishing/verification requirements
   that Google presents. External Testing Gmail refresh tokens expire after seven
   days, so Testing is unsuitable for unattended production sending.
3. Create a Web application OAuth client. For a one-time setup using Google's
   [OAuth Playground](https://developers.google.com/oauthplayground/), register
   `https://developers.google.com/oauthplayground` as its authorized redirect URI.
4. In Playground settings select **Use your own OAuth credentials**, enter this
   client's ID/secret, set access type **Offline** and consent prompt **Consent**.
   Enter only `https://www.googleapis.com/auth/gmail.send` as the scope. Authorize
   while signed in as the chosen sender; exchange the authorization code for tokens.
   Copy the refresh token directly into Render's secret environment settings.
   Do not paste tokens into chat, source files, screenshots, tickets or logs.
   If no refresh token is returned, revoke the prior app grant and authorize again
   with offline access and consent. Remove the Playground redirect after setup if
   it will no longer be used. Keep the same OAuth client active.
5. In the existing Render backend service set `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GMAIL_FROM`, and
   `CONTACT_EMAIL_TO=princebrealty@gmail.com`. Keep GMAIL_FROM as the authorized
   dedicated sender mailbox. Placeholders
   are in `.env.example`; real values belong only in Render/private local env.
   Save/redeploy the backend (`npm ci`, `npm start`), then deploy the website.
   No database migration or SMTP configuration is needed.

The backend exchanges the refresh token over HTTPS at Google's token endpoint,
caches access tokens until one minute before expiry, and sends a UTF-8 MIME
message through `users/me/messages/send`. Requests have timeouts. A failed send
is not automatically replayed because an ambiguous timeout can already have sent
mail. A 401 invalidates the cached token for the next visitor retry. Revoked tokens
or sender password/security changes can require repeating authorization.

Google references: [sending](https://developers.google.com/workspace/gmail/api/guides/sending),
[offline authorization](https://developers.google.com/identity/protocols/oauth2/web-server),
[scope](https://developers.google.com/workspace/gmail/api/auth/scopes),
[token lifetime](https://developers.google.com/identity/protocols/oauth2).

### Contact verification

Run `node --test test/contact.test.js` without a database. Provider requests are
mocked; tests cover validation, origin rejection, quota, MIME/recipient/Reply-To,
token reuse and Google token/send failures. Run the website's `npm test` too.
After deployment, submit a uniquely identified enquiry from mobile and desktop,
confirm pending/disabled state, success and reset, then check the actual
princebrealty@gmail.com inbox/spam and reply to confirm Reply-To. Exercise a
controlled provider failure in staging and confirm retained values and retry.
Do not deliberately invalidate production credentials to test failure.

Actual inbox delivery has **not been verified** in this implementation session;
Google authorization, Render secret configuration and deployed smoke checks remain
operator steps. Gmail acceptance and inbox delivery must be recorded separately.

Verification in this change: all 20 website tests passed, including contact DOM
flows with 390px and 1440px window widths (pending, duplicate prevention, success,
reset, invalid email and provider failure with retained input). These are jsdom
checks, not rendered mobile/desktop browser checks; visual layout, on-device
interaction and deployed end-to-end delivery remain unverified. Backend contact
and exchange-rate tests passed (9 tests). Database-dependent suites were not run.


### Diagnosing contact 503 responses

The contact route has one 503 response, used when its sender throws. Health only
checks PostgreSQL, not Google credentials or Gmail availability. Before returning
503, the route now writes `Contact submission failed` to stderr with a stage:

- `configuration`: missing variable names or `invalid_GMAIL_FROM` / `invalid_CONTACT_EMAIL_TO` (no values).
- `oauth_token_refresh`: token HTTP/network/timeout/response failure.
- `gmail_api_send`: Gmail HTTP/network/timeout/response failure.

Google HTTP status, numeric error code and recognized symbolic error codes/reasons
are included when available. Raw Google messages, error descriptions, tokens,
mailbox addresses, visitor data and MIME contents are excluded. Unknown symbolic
codes are omitted. There are no automatic send retries.

The exact backend variables remain `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`GOOGLE_REFRESH_TOKEN`, `GMAIL_FROM`, and `CONTACT_EMAIL_TO`. They are read when the app starts, so save
Render environment changes and redeploy/restart. No alternative Gmail variable
names are read. The refresh token must belong to this OAuth client and the Google
mailbox specified by GMAIL_FROM with gmail.send permission.

Deploy this change, then submit one valid enquiry from the deployed contact page.
For failure, inspect Render logs at that time for `Contact submission failed` and
its stage/code: missing configuration identifies the variable; `invalid_client`
points to OAuth client credentials; `invalid_grant` requires checking/re-authorizing
the refresh grant; a Gmail permission error requires checking scope, API enablement
and sender authorization. For success expect HTTP 200 `{success:true}`, then check
the actual princebrealty@gmail.com inbox/spam and Reply-To. A 200 means Google
accepted the request; inbox delivery remains a separate check.


### Contact recipient on Render

On the `prince-b-wcm-backend` Render service set
`CONTACT_EMAIL_TO=princebrealty@gmail.com`, then save and redeploy/restart.
Keep the existing GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN
and dedicated GMAIL_FROM unchanged. CONTACT_EMAIL_TO supplies the To header;
GMAIL_FROM supplies From and the validated visitor email supplies Reply-To.
The request body cannot override the recipient. There is no legacy inbox fallback.
Missing, blank or invalid recipient configuration prevents any Google request,
logs the configuration issue without its value, and returns the existing 503 JSON
`{"error":"Unable to send your message. Please try again."}`.
Submit one enquiry after deployment, confirm HTTP 200, and check the new inbox
and Reply-To. Local tests inspect mocked outgoing MIME; actual inbox delivery
requires this deployed check.
