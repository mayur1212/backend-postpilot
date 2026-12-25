# Database schema

[Initial PostgreSQL migration](migrations/001_initial.sql) · [Image format migration](migrations/002_generated_image_format.sql)

| Table | Keys and constraints |
| --- | --- |
| `users` | UUID primary key, unique lowercased email, bcrypt password hash |
| `sessions` | Session UUID used as JWT `jti`, user FK, expiration |
| `business_profiles` | Unique `user_id`; `(id,user_id)` supports tenant-safe post references |
| `generated_images` | UUID, user FK, local, Cloudinary, or Netlify Blobs storage kind, and PNG or JPEG format |
| `posts` | Composite ownership FKs to the business and optional image, a user-scoped unique client request ID, one of four visible statuses |
| `schedules` | Post and owner FK, UTC start and next-run instants, wall date/time, IANA zone, frequency and optional weekdays |
| `publication_jobs` | Schedule/post FK, unique idempotency key and occurrence, retry and attempt counters, lease ID and time, outcome |
| `published_posts` | Job and owned-post FKs, unique job and post occurrence, snapshot JSON, publication time |
| `activity_logs` | User FK, optional post FK, action, status, message, timestamp |
| `schema_migrations` | Migration filenames applied transactionally under a PostgreSQL advisory lock |

Daily, weekly, and custom schedules use the wall-time anchor for recurrence. `timestamptz` values represent instants and are returned as UTC ISO strings. A partial unique index limits each post to one active schedule. Partial indexes cover due schedules, eligible publication retries, and stale job leases. Feed and activity indexes support per-account listing in descending time order.

Visible post states are `draft`, `scheduled`, `published`, and `failed`. Job states are `pending`, `processing`, `retry`, `published`, `failed`, and `cancelled`. A successful recurring occurrence leaves the post Scheduled while there is a future run. Cancelling its active schedule moves the post to Published if any feed entry exists or Draft otherwise. A post’s deletion cascades to its schedules, jobs, and feed entries. Activity retains the event with a null post reference.
