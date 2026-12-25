ALTER TABLE generated_images
  DROP CONSTRAINT generated_images_storage_check;

ALTER TABLE generated_images
  ADD CONSTRAINT generated_images_storage_check
  CHECK (storage IN ('local', 'cloudinary', 'netlify'));
