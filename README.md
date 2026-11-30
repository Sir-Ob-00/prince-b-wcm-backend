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
