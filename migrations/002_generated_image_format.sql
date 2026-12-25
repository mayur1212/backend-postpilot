ALTER TABLE generated_images
  ADD COLUMN format text NOT NULL DEFAULT 'png' CHECK (format IN ('png', 'jpg'));
