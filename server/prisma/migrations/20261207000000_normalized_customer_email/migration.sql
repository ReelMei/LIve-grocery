ALTER TABLE "User"
ADD CONSTRAINT "User_email_normalized_check"
CHECK ("email" = lower("email") AND "email" !~ '[[:space:]]');
