ALTER TABLE skill_files DROP CONSTRAINT IF EXISTS skill_files_content_size_check;
--> statement-breakpoint
ALTER TABLE skill_files ADD CONSTRAINT skill_files_content_size_check CHECK (octet_length(content) <= 10485760) NOT VALID;
