CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_expiry ON sessions (user_id, expires_at);

CREATE TABLE business_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users ON DELETE CASCADE,
  business_name text NOT NULL,
  category text NOT NULL,
  description text NOT NULL,
  services text[] NOT NULL DEFAULT '{}',
  location text NOT NULL,
  keywords text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);

CREATE TABLE generated_images (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  storage text NOT NULL CHECK (storage IN ('local', 'cloudinary')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);

CREATE TABLE posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  business_id uuid NOT NULL,
  client_request_id uuid,
  topic text NOT NULL,
  content_category text NOT NULL,
  writing_style text NOT NULL,
  additional_instructions text NOT NULL DEFAULT '',
  title text NOT NULL,
  description text NOT NULL,
  call_to_action text NOT NULL,
  hashtags text[] NOT NULL DEFAULT '{}',
  image_prompt text NOT NULL DEFAULT '',
  image_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'published', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id, user_id) REFERENCES business_profiles (id, user_id),
  FOREIGN KEY (image_id, user_id) REFERENCES generated_images (id, user_id),
  UNIQUE (id, user_id),
  UNIQUE (user_id, client_request_id)
);
CREATE INDEX posts_user_updated ON posts (user_id, updated_at DESC, id DESC);

CREATE TABLE schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL,
  user_id uuid NOT NULL,
  scheduled_at timestamptz NOT NULL,
  local_date date NOT NULL,
  local_time time NOT NULL,
  frequency text NOT NULL CHECK (frequency IN ('once', 'daily', 'weekly', 'custom')),
  timezone text NOT NULL,
  custom_interval int CHECK (custom_interval BETWEEN 1 AND 52),
  selected_weekdays smallint[] NOT NULL DEFAULT '{}' CHECK (
    selected_weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]
  ),
  next_run_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (post_id, user_id) REFERENCES posts (id, user_id) ON DELETE CASCADE,
  CHECK (is_active = (next_run_at IS NOT NULL)),
  CHECK ((frequency = 'custom') = (custom_interval IS NOT NULL)),
  CHECK (frequency = 'custom' OR cardinality(selected_weekdays) = 0),
  UNIQUE (id, post_id)
);
CREATE UNIQUE INDEX schedules_one_active_per_post ON schedules (post_id) WHERE is_active;
CREATE INDEX schedules_due ON schedules (next_run_at, id) WHERE is_active;
CREATE INDEX schedules_user_next ON schedules (user_id, next_run_at, id) WHERE is_active;

CREATE TABLE publication_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL,
  schedule_id uuid NOT NULL,
  scheduled_occurrence timestamptz NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'retry', 'published', 'failed', 'cancelled')),
  retry_count int NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 3),
  attempt_count int NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  locked_at timestamptz,
  lease_id uuid,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (schedule_id, post_id) REFERENCES schedules (id, post_id) ON DELETE CASCADE,
  UNIQUE (schedule_id, scheduled_occurrence),
  CHECK ((status = 'processing') = (lease_id IS NOT NULL AND locked_at IS NOT NULL))
);
CREATE INDEX publication_jobs_eligible ON publication_jobs (next_retry_at, id)
  WHERE status IN ('pending', 'retry');
CREATE INDEX publication_jobs_stale ON publication_jobs (locked_at) WHERE status = 'processing';

CREATE TABLE published_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE REFERENCES publication_jobs ON DELETE CASCADE,
  post_id uuid NOT NULL,
  user_id uuid NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  scheduled_occurrence timestamptz NOT NULL,
  content jsonb NOT NULL,
  published_at timestamptz NOT NULL,
  FOREIGN KEY (post_id, user_id) REFERENCES posts (id, user_id) ON DELETE CASCADE,
  UNIQUE (post_id, scheduled_occurrence)
);
CREATE INDEX published_posts_user_time ON published_posts (user_id, published_at DESC, id DESC);

CREATE TABLE activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  post_id uuid REFERENCES posts ON DELETE SET NULL,
  action text NOT NULL,
  status text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_logs_user_time ON activity_logs (user_id, created_at DESC, id DESC);
