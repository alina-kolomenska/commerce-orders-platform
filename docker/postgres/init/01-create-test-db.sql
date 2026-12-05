-- Separate database for integration tests (TEST_DATABASE_URL). Runs only on first container start.
CREATE DATABASE orders_test OWNER orders;
