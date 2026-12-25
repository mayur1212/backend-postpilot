# PostPilot API contract

The default base URL is `http://localhost:5000/api`. JSON request bodies use `Content-Type: application/json`. Successful requests return `{ "data": ... }`. Write operations are scoped to the authenticated account. List responses use `{ "items": [], "total": 0, "page": 1, "pageSize": 20 }` inside `data`. Timestamps are ISO 8601 UTC strings. IDs are UUIDs.

## Authentication and profiles

| Method and path | Request and response |
| --- | --- |
| `POST /auth/register` | `fullName`, `email`, `password`. Returns `{user,token}` and HTTP 201 for a native session. |
| `POST /auth/login` | `email`, `password`. Returns `{user,token}` for a native session. |
| `GET /auth/me` | Returns `{id,fullName,email,createdAt}`. |
| `POST /auth/logout` | Revokes the current session. Returns 204. |
| `GET /users/profile` | Same user object as `/auth/me`. |
| `PUT /users/profile` | `fullName`, `email`, and `currentPassword` when changing email. Returns the user. |
| `GET /business` | Returns the business profile or `null` before onboarding. |
| `POST /business` | Creates the profile and returns 201. |
| `PUT /business` | Replaces the business profile fields. |

Send `Authorization: Bearer <token>` for native and API-tool requests. Expo Web sends `X-PostPilot-Client: web` and its allowed `Origin` on login and registration. This returns `{user}` and sets an HttpOnly cookie. Send that cookie on private requests and the same allowed origin for mutations.

Business payload fields are `businessName`, `category`, `description`, `services` (string array), `location`, and `keywords` (string array). The response includes `id`. Register requires at least eight password characters. BCrypt’s 72-byte input limit applies.

## AI and media

| Method and path | Request and response |
| --- | --- |
| `POST /ai/generate-content` | `topic`, `contentCategory`, `writingStyle`, optional `additionalInstructions`. |
| `POST /ai/regenerate-content` | Same fields with optional `previous` containing `title`, `description`, and `callToAction`. |
| `POST /ai/generate-image`, `POST /ai/regenerate-image` | `imagePrompt` and optional `title` and `description`. Returns `{imageId,imageUrl}` and HTTP 201. |
| `GET /media/:id` | Authenticated owner only. Returns `image/png` or `image/jpeg`. |
| `HEAD /media/:id` | Authenticated owner only. Returns the image’s content type without downloading it. |

Content generation returns `{title,description,callToAction,hashtags,imagePrompt}`. `imageUrl` is an API-origin-relative path such as `/api/media/<imageId>`. Both previews and downloads use the current auth credentials.

## Posts

| Method and path | Request and response |
| --- | --- |
| `POST /posts` | Brief, generated content fields, and optional `imageId`. An optional `clientRequestId` supports safe replay. Creates a draft and returns 201 or returns 200 with the original post on replay. |
| `GET /posts` | Optional `status`, `search`, `page`, `pageSize`. Lists the signed-in user’s posts. |
| `GET /posts/:id` | Returns a post including status, image and active schedule references, and timestamps. |
| `PUT /posts/:id` | The same content fields as draft creation. Use `imageId: null` to clear the image. |
| `DELETE /posts/:id` | Removes the post and linked schedules, jobs, and feed entries. Returns 204. |

Post statuses are `draft`, `scheduled`, `published`, and `failed`.

## Schedules

| Method and path | Request and response |
| --- | --- |
| `POST /schedules` | Schedule input plus `postId`. Returns 201 or 200 on an identical active request. |
| `GET /schedules` | Lists active schedules with pagination. |
| `GET /schedules/calendar?from=…&to=…` | Range of up to 45 days in ISO instants, start inclusive and end exclusive. Returns projected occurrences with `occurrenceAt`. |
| `GET /schedules/:id` | Returns a schedule and its active state. |
| `PUT /schedules/:id` | Updates the active schedule from schedule input. |
| `DELETE /schedules/:id` | Cancels the schedule, returns 204, and leaves the post. |
| `POST /schedules/:id/retry` | Requeues a paused failed occurrence and returns 202. |

A schedule input looks like this.

```json
{
  "localDate": "2027-01-04",
  "localTime": "10:15",
  "timezone": "Asia/Kolkata",
  "frequency": "custom",
  "customInterval": 2,
  "selectedWeekdays": [1, 5]
}
```

`frequency` can be `once`, `daily`, `weekly`, or `custom`. Custom intervals accept 1–52. With weekdays, the interval means weeks. With no weekdays, it means days. Weekday numbers use Monday=1 through Sunday=7. The response includes the original local values, UTC `scheduledAt`, current `nextRunAt`, `isActive`, `postId`, `title`, and `postStatus`.

## Dashboard and feed

| Method and path | Response |
| --- | --- |
| `GET /dashboard/stats` | `total`, `draft`, `scheduled`, `published`, `failed`, `publicationCount`, and up to ten `failedJobs` with `lastError` and `attempts`. |
| `GET /dashboard/upcoming` | Up to ten upcoming active schedules. |
| `GET /dashboard/activity` | Paginated actions with message, status, and timestamp. |
| `GET /published-posts` | Paginated feed snapshots with scheduled and published timestamps. |
| `GET /health` | Database readiness. Returns 503 if the database or schema is unavailable. |

## Errors

```json
{
  "error": {
    "code": "PAST_SCHEDULE",
    "message": "Choose a date and time in the future."
  }
}
```

400 means validation failed. 401 means invalid login or missing, expired, or revoked session. 403 covers disallowed browser origins. 404 means an owned object could not be found. 409 covers duplicate email, competing active schedules, and conflicting state. 422 covers AI refusals and requests the provider cannot accept. 429 covers local or provider rate limits. 502, 503, and 504 cover provider, storage, database, or timeout failures. Field-specific validation errors include a `fields` object.

For example, after signing in with a native session, use the token to refresh the schedule summary.

```sh
curl http://localhost:5000/api/dashboard/stats -H "Authorization: Bearer ${POSTPILOT_TOKEN}"
```
